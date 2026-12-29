/** Merge/search key: lowercased, whitespace-collapsed (L4: same item only once). */
export function normalizeItemName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Result of parsing a free-text item line such as "500 g Hack" (K7). */
export interface ParsedItemLine {
  name: string;
  quantity?: number;
  unit?: string;
}

const FRACTIONS: Record<string, number> = {
  '½': 0.5,
  '⅓': 1 / 3,
  '¼': 0.25,
  '¾': 0.75,
  '⅔': 2 / 3,
  '⅛': 0.125,
};

/** Common German shopping units; matching is case-insensitive. */
const UNITS = new Set([
  'g',
  'kg',
  'mg',
  'l',
  'ml',
  'el',
  'tl',
  'prise',
  'prisen',
  'stück',
  'stk',
  'bund',
  'dose',
  'dosen',
  'glas',
  'gläser',
  'packung',
  'packungen',
  'päckchen',
  'becher',
  'zehe',
  'zehen',
  'scheibe',
  'scheiben',
  'würfel',
  'tasse',
  'tassen',
  'blatt',
  'blätter',
  'rolle',
  'rollen',
  // Common in recipe ingredient lines ("2 Stängel Basilikum"), so the herb
  // merges by its name instead of by "Stängel Basilikum" (#61).
  'stängel',
  'teelöffel',
  'esslöffel',
  'zweig',
  'zweige',
  'kopf',
  'köpfe',
  'knolle',
  'knollen',
]);

/**
 * Spellings clients send for the same unit, mapped to how it is shown. The
 * iOS app stores ASCII tokens ("stueck", "packung"), the web app and recipe
 * imports send "Stück"; without this they never sum up (L4).
 */
const UNIT_SPELLINGS: Record<string, string> = {
  g: 'g',
  gr: 'g',
  gramm: 'g',
  kg: 'kg',
  kilo: 'kg',
  kilogramm: 'kg',
  ml: 'ml',
  l: 'l',
  liter: 'l',
  stück: 'Stück',
  stueck: 'Stück',
  stk: 'Stück',
  'stk.': 'Stück',
  st: 'Stück',
  'st.': 'Stück',
  packung: 'Packung',
  pck: 'Packung',
  'pck.': 'Packung',
  pkg: 'Packung',
  el: 'EL',
  esslöffel: 'EL',
  tl: 'TL',
  teelöffel: 'TL',
};

/** Display spelling of a unit; units without a known spelling come back trimmed. */
export function canonicalUnit(unit: string): string {
  const trimmed = unit.trim();
  return UNIT_SPELLINGS[trimmed.toLowerCase()] ?? trimmed;
}

function parseQuantityToken(token: string): number | null {
  const fraction = FRACTIONS[token];
  if (fraction !== undefined) {
    return fraction;
  }
  // "1,5" and "1.5" are both common in German input.
  if (/^\d+(?:[.,]\d+)?$/.test(token)) {
    return Number.parseFloat(token.replace(',', '.'));
  }
  // "1½" without a space.
  const combined = /^(\d+)([½⅓¼¾⅔⅛])$/.exec(token);
  if (combined !== null) {
    return Number.parseInt(combined[1] as string, 10) + (FRACTIONS[combined[2] as string] ?? 0);
  }
  // ASCII fractions: "1/2", also "1 1/2" collapses to the token "1/2" only
  // when written without the whole part.
  const slash = /^(\d+)\/(\d+)$/.exec(token);
  if (slash !== null) {
    const numerator = Number.parseInt(slash[1] as string, 10);
    const denominator = Number.parseInt(slash[2] as string, 10);
    return denominator > 0 ? numerator / denominator : null;
  }
  return null;
}

/**
 * Parses "2 Milch", "Milch 1,5 l" style prefixes: an optional leading
 * quantity (with optional fraction part) and an optional unit, the rest is
 * the item name. Lines that do not match the pattern become just a name.
 */
export function parseItemLine(line: string): ParsedItemLine {
  const tokens = line.trim().replace(/\s+/g, ' ').split(' ');
  let index = 0;

  let quantity = tokens[0] === undefined ? null : parseQuantityToken(tokens[0]);
  if (quantity !== null) {
    index = 1;
    // "1 ½" — integer followed by a fraction.
    const fractionPart = tokens[1] === undefined ? undefined : FRACTIONS[tokens[1]];
    if (Number.isInteger(quantity) && fractionPart !== undefined) {
      quantity += fractionPart;
      index = 2;
    }
  }

  let unit: string | undefined;
  const unitToken = tokens[index]?.replace(/\.$/, '');
  if (quantity !== null && unitToken !== undefined && UNITS.has(unitToken.toLowerCase())) {
    unit = unitToken;
    index += 1;
  }

  const name = tokens.slice(index).join(' ').trim();
  if (name === '') {
    // "500 g" alone: better an odd name than a lost line.
    return { name: line.trim() };
  }
  return {
    name,
    ...(quantity === null ? {} : { quantity }),
    ...(unit === undefined ? {} : { unit }),
  };
}

/** A size chip such as "500 g" or "1,5 l": quantity and unit, nothing else. */
export interface ParsedSize {
  quantity: number;
  unit: string;
}

export function parseSize(size: string): ParsedSize | undefined {
  const tokens = size.trim().replace(/\s+/g, ' ').split(' ');
  if (tokens.length !== 2) {
    return undefined;
  }
  const quantity = parseQuantityToken(tokens[0] as string);
  const unit = (tokens[1] as string).replace(/\.$/, '');
  if (quantity === null || !UNITS.has(unit.toLowerCase())) {
    return undefined;
  }
  return { quantity, unit };
}

/** Fixed special flags an entry can carry while shopping (badges, not modifiers). */
export const ENTRY_FLAGS = ['Angebot', 'Dringend', "Wenn's passt"] as const;

/**
 * An entry's variant holds one or more modifiers as a comma-separated list
 * ("Bio, Festkochend, Annabelle"). Splits it for chips and learning.
 */
export function splitVariants(variant: string | null | undefined): string[] {
  if (variant == null) {
    return [];
  }
  return variant
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/** Joins modifiers back into the canonical comma-separated variant string. */
export function joinVariants(variants: string[]): string {
  return variants.join(', ');
}

/**
 * Whether two variants hold the same modifiers: order, case and spacing
 * don't matter ("Salami, Airfryer" is "airfryer,salami"), so they merge (L4).
 */
export function sameVariant(a: string | null | undefined, b: string | null | undefined): boolean {
  const key = (variant: string | null | undefined) =>
    [...new Set(splitVariants(variant).map((modifier) => modifier.toLowerCase()))].sort().join(',');
  return key(a) === key(b);
}
