import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_CATEGORY_KEYS, normalizeItemName, parseIconId, parseSize } from '@drauf/shared';
import { describe, expect, it } from 'vitest';
import {
  buildCatalogIndex,
  CATALOG_ICON_PACK,
  catalogIconsDir,
  loadCatalog,
} from '../src/index.js';

const items = loadCatalog();

describe('catalogue data', () => {
  it('covers several hundred items across all base categories', () => {
    expect(items.length).toBeGreaterThanOrEqual(250);
    const coveredKeys = new Set(items.map((item) => item.categoryKey));
    expect([...BASE_CATEGORY_KEYS].filter((key) => !coveredKeys.has(key))).toEqual([]);
  });

  it('uses only known category keys', () => {
    for (const item of items) {
      expect(BASE_CATEGORY_KEYS.has(item.categoryKey), item.categoryKey).toBe(true);
    }
  });

  it('has an icon on every item', () => {
    for (const item of items) {
      expect(item.icon.length, item.name).toBeGreaterThan(0);
    }
  });

  it('uses only emoji or icons of its own pack, and every pack icon exists', () => {
    for (const item of items) {
      const ref = parseIconId(item.icon);
      if (ref.type === 'pack') {
        expect(ref.pack, item.name).toBe(CATALOG_ICON_PACK);
        expect(existsSync(join(catalogIconsDir(), `${ref.key}.svg`)), item.name).toBe(true);
      }
    }
  });

  it('draws its pack icons as black strokes on a 72×72 grid only', () => {
    const files = readdirSync(catalogIconsDir()).filter((file) => file.endsWith('.svg'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const svg = readFileSync(join(catalogIconsDir(), file), 'utf8');
      expect(svg, file).toContain('viewBox="0 0 72 72"');
      const paints = [...svg.matchAll(/(?:fill|stroke)="([^"]*)"/g)].map((match) => match[1]);
      expect(
        paints.filter((paint) => paint !== 'none' && paint !== '#000000'),
        file,
      ).toEqual([]);
    }
  });

  it('keeps names and synonyms unique across the whole catalogue', () => {
    const seen = new Map<string, string>();
    for (const item of items) {
      for (const alias of [item.name, ...item.synonyms]) {
        const key = normalizeItemName(alias);
        const existing = seen.get(key);
        expect(existing, `"${alias}" of ${item.name} already used by ${existing}`).toBeUndefined();
        seen.set(key, item.name);
      }
    }
  });

  it('has sizes that parse into quantity and unit (they become chips)', () => {
    for (const item of items) {
      for (const size of item.sizes) {
        expect(parseSize(size), `${item.name}: "${size}"`).toBeDefined();
      }
    }
  });

  it('has no duplicate varieties or empty strings', () => {
    for (const item of items) {
      const varieties = item.varieties.map((v) => v.trim().toLowerCase());
      expect(new Set(varieties).size, item.name).toBe(varieties.length);
      for (const value of [...item.varieties, ...item.synonyms, ...item.sizes]) {
        expect(value.trim(), item.name).not.toBe('');
      }
    }
  });
});

describe('catalogue index', () => {
  const index = buildCatalogIndex(items);

  it('finds items by name prefix, case-insensitively', () => {
    const results = index.search('nud', 5);
    expect(results.map((item) => item.name)).toContain('Nudeln');
  });

  it('finds items by synonym', () => {
    const results = index.search('pasta', 5);
    expect(results.map((item) => item.name)).toContain('Nudeln');
    expect(index.byName.get('paradeiser')?.name).toBe('Tomaten');
  });

  it('respects the limit and returns unique items', () => {
    const results = index.search('k', 5);
    expect(results.length).toBeLessThanOrEqual(5);
    expect(new Set(results).size).toBe(results.length);
  });

  it('returns nothing for empty queries', () => {
    expect(index.search('  ', 5)).toEqual([]);
  });
});

describe('catalogue match (category guessing)', () => {
  const index = buildCatalogIndex(items);

  it('matches exact names and synonyms', () => {
    expect(index.match('Spinat')?.name).toBe('Spinat');
    expect(index.match('Paradeiser')?.name).toBe('Tomaten');
  });

  it('matches the singular of a plural catalogue name', () => {
    expect(index.match('Zwiebel')?.name).toBe('Zwiebeln');
    expect(index.match('Rote Zwiebel')?.name).toBe('Zwiebeln');
  });

  it('matches German compounds by their head noun', () => {
    expect(index.match('Babyspinat')?.name).toBe('Spinat');
    expect(index.match('Zwiebelsuppe')?.name).toBe('Suppe');
  });

  it('uses only the last word, so modifiers never match', () => {
    // "Zwiebelsuppe" is a soup, not an onion.
    expect(index.match('Zwiebelsuppe')?.name).not.toBe('Zwiebeln');
  });

  it('prefers the longest suffix', () => {
    expect(index.match('Bio-Olivenöl')?.name).toBe('Olivenöl');
  });

  it('ignores qualifiers in brackets, after a comma and flour types', () => {
    expect(index.match('Pizza (TK)')?.name).toBe('Pizza');
    expect(index.match('Ingwer, frisch')?.name).toBe('Ingwer');
    expect(index.match('Knoblauchzehe (optional)')?.name).toBe('Knoblauch');
    expect(index.match('Butter (vegane Alternative: Margarine)')?.name).toBe('Butter');
    expect(index.match('Dinkelmehl Type 630')?.name).toBe('Mehl');
    expect(index.match('(optional)')).toBeUndefined();
    expect(index.match(', frisch')).toBeUndefined();
  });

  it('matches common misspellings and instant noodles', () => {
    expect(index.match('Wallnuss')?.name).toBe('Walnüsse');
    expect(index.match('Instant Nudeln')?.name).toBe('Instantnudeln');
  });

  it('refuses short risky suffixes and unknown names', () => {
    // Suffixes shorter than four characters never match ("...tee" vs "Tee").
    expect(index.match('Karamelltee')).toBeUndefined();
    expect(index.match('Xyzzy')).toBeUndefined();
    expect(index.match('')).toBeUndefined();
  });
});
