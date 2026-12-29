import type { CatalogIndex } from '@drauf/catalog';
import { canonicalUnit, normalizeItemName } from '@drauf/shared';
import type { Database } from '../db/index.js';
import {
  createEntryPortion,
  createListEntry,
  deleteListEntry,
  deletePortionsForEntry,
  findMergeableEntry,
  getCatalogIcons,
  getCatalogUsage,
  getListHouseholdId,
  listCategories,
  listEntriesForList,
  listPortionsForEntries,
  movePortionsToEntry,
  recordCatalogUsage,
  setEntryList,
  updateListEntry,
} from '../db/repositories.js';
import type { EntryPortion, ListEntry, PortionOrigin } from '../db/schema/types.js';
import { parseFieldTimes } from '../sync/field-times.js';

export { normalizeItemName } from '@drauf/shared';

function normalizeOptional(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

export interface QuantityGroup {
  unit: string | null;
  quantity: number;
  /** Pack count, only when one counted portion makes up the group (2 × 500 g). */
  count?: number;
}

export interface EntryView extends ListEntry {
  /** Summed per unit (200 g + 300 g = 500 g); different units stay side by side. */
  quantities: QuantityGroup[];
  /** Every partial quantity with its origin, so merges stay traceable. */
  portions: EntryPortion[];
  /** Catalogue icon for tile views; resolved by name, null when unknown. */
  icon: string | null;
  /** Transient: an LLM category guess is running for this entry (#60). */
  categorizing?: boolean;
}

export function buildEntryView(
  entry: ListEntry,
  portions: EntryPortion[],
  catalog?: CatalogIndex,
  icons?: ReadonlyMap<string, string>,
): EntryView {
  const groups = new Map<string | null, { sum: number; portions: EntryPortion[] }>();
  for (const portion of portions) {
    // A bare pack count ("3") contributes like an unitless quantity of 3.
    const effective =
      portion.quantity === null ? portion.count : (portion.count ?? 1) * portion.quantity;
    if (effective === null) {
      continue;
    }
    // Spellings of one unit ("stueck", "Stück", "dose", "Dose") share a group.
    const key =
      portion.quantity === null || portion.unit === null
        ? null
        : canonicalUnit(portion.unit).toLowerCase();
    const group = groups.get(key) ?? { sum: 0, portions: [] };
    group.sum += effective;
    group.portions.push(portion);
    groups.set(key, group);
  }
  // No unit conversion in v1: each distinct unit is its own group. A group
  // made of one counted portion keeps both numbers visible (2 × 500 g);
  // merged groups sum count × quantity as before.
  const quantities: QuantityGroup[] = [...groups.entries()].map(([key, group]) => {
    const first = group.portions[0]?.unit ?? null;
    const unit = key === null || first === null ? null : canonicalUnit(first);
    const only = group.portions.length === 1 ? group.portions[0] : undefined;
    if (only !== undefined && only.quantity !== null && only.count !== null && only.count > 1) {
      return { unit, quantity: only.quantity, count: only.count };
    }
    return { unit, quantity: group.sum };
  });
  // The household's picked icon wins over the catalogue matcher (#43).
  const icon = icons?.get(entry.nameNormalized) ?? catalog?.match(entry.name)?.icon ?? null;
  return { ...entry, quantities, portions, icon };
}

/** The household's icon overrides for a list, for building its entry views. */
async function iconsForList(
  database: Database,
  listId: string,
): Promise<Map<string, string> | undefined> {
  const householdId = await getListHouseholdId(database, listId);
  return householdId === undefined ? undefined : getCatalogIcons(database, householdId);
}

export interface AddItemInput {
  name: string;
  quantity?: number;
  unit?: string;
  count?: number;
  variant?: string;
  note?: string;
  /** Validated against the list's households by the caller. */
  categoryId?: string | null;
  /** Validated by the caller; absent = the item's remembered store, if any. */
  storeId?: string | null;
}

export interface AddItemResult {
  entry: ListEntry;
  merged: boolean;
  /** The portion this add created, so clients can edit exactly it (#48). */
  portionId: string;
}

/**
 * Guesses the category for an uncategorized item (K3): the household's own
 * learned choice wins, then a catalogue match (exact name/synonym or German
 * compound head, e.g. "Zwiebelsuppe" → Suppe) resolved to the household's
 * category.
 */
async function guessCategoryId(
  database: Database,
  householdId: string,
  name: string,
  nameNormalized: string,
  catalog: CatalogIndex | undefined,
): Promise<string | null> {
  const usage = await getCatalogUsage(database, householdId, nameNormalized);
  if (usage !== undefined && usage.categoryId !== null) {
    return usage.categoryId;
  }
  const item = catalog?.match(name);
  if (item === undefined) {
    return null;
  }
  const categories = await listCategories(database, householdId);
  return categories.find((category) => category.key === item.categoryKey)?.id ?? null;
}

/**
 * Adds an item to a list: merges into the unchecked entry with the same
 * normalized name and variant if one exists, otherwise creates a new entry.
 * The quantity is always recorded as a separate portion with its origin.
 * Items without a category get one guessed from history or the catalogue.
 */
export async function addItemToList(
  database: Database,
  listId: string,
  userId: string | null,
  input: AddItemInput,
  origin: PortionOrigin = 'manual',
  catalog?: CatalogIndex,
  /** Recipe provenance snapshot for the created portion (#117). */
  source?: { title: string | null; date: string | null },
): Promise<AddItemResult> {
  const nameNormalized = normalizeItemName(input.name);
  const variant = normalizeOptional(input.variant);
  const note = normalizeOptional(input.note);

  const householdId = await getListHouseholdId(database, listId);
  let categoryId = input.categoryId ?? null;
  if (categoryId === null && householdId !== undefined) {
    categoryId = await guessCategoryId(database, householdId, input.name, nameNormalized, catalog);
  }
  // Stamped at add time, not resolved at read: changing the preference later
  // only affects future adds, and offline replays stay deterministic.
  let storeId = input.storeId ?? null;
  if (input.storeId === undefined && householdId !== undefined) {
    storeId = (await getCatalogUsage(database, householdId, nameNormalized))?.storeId ?? null;
  }
  const existing = await findMergeableEntry(database, listId, nameNormalized, variant);
  let entry: ListEntry;
  let merged: boolean;
  if (existing !== undefined) {
    merged = true;
    entry = existing;
    // Like the note, category and store are adopted on merge only when unset.
    const patch = {
      ...(note !== null && existing.note === null ? { note } : {}),
      ...(categoryId !== null && existing.categoryId === null ? { categoryId } : {}),
      ...(storeId !== null && existing.storeId === null ? { storeId } : {}),
    };
    if (Object.keys(patch).length > 0) {
      await updateListEntry(database, existing.id, patch);
      entry = { ...existing, ...patch };
    }
  } else {
    merged = false;
    entry = await createListEntry(database, {
      listId,
      name: input.name.trim().replace(/\s+/g, ' '),
      nameNormalized,
      variant,
      note,
      categoryId,
      storeId,
    });
  }

  const portion = await createEntryPortion(database, {
    entryId: entry.id,
    quantity: input.quantity ?? null,
    unit: normalizeOptional(input.unit),
    count: input.count ?? null,
    origin,
    sourceTitle: source?.title ?? null,
    sourceDate: source?.date ?? null,
    addedById: userId,
  });

  // Every add path (REST, sync replay, import) feeds the household's
  // shopping history, which powers quick-add suggestions (K4).
  if (householdId !== undefined) {
    await recordCatalogUsage(database, householdId, {
      name: entry.name,
      nameNormalized: entry.nameNormalized,
      quantity: input.quantity ?? null,
      unit: normalizeOptional(input.unit),
      count: input.count ?? null,
      variant,
      note,
      categoryId: entry.categoryId,
    });
  }
  return { entry, merged, portionId: portion.id };
}

export async function getEntryViews(
  database: Database,
  listId: string,
  catalog?: CatalogIndex,
): Promise<EntryView[]> {
  const entries = await listEntriesForList(database, listId);
  const portions = await listPortionsForEntries(
    database,
    entries.map((entry) => entry.id),
  );
  const icons = await iconsForList(database, listId);
  const byEntry = new Map<string, EntryPortion[]>();
  for (const portion of portions) {
    const group = byEntry.get(portion.entryId);
    if (group === undefined) {
      byEntry.set(portion.entryId, [portion]);
    } else {
      group.push(portion);
    }
  }
  return entries.map((entry) => buildEntryView(entry, byEntry.get(entry.id) ?? [], catalog, icons));
}

export async function getEntryView(
  database: Database,
  entry: ListEntry,
  catalog?: CatalogIndex,
): Promise<EntryView> {
  const icons = await iconsForList(database, entry.listId);
  return buildEntryView(entry, await listPortionsForEntries(database, [entry.id]), catalog, icons);
}

export interface MoveEntryResult {
  /** The surviving entry on the target list. */
  entry: ListEntry;
  /** True when it merged into an existing entry there. */
  merged: boolean;
}

/**
 * Moves an entry to another list (#116). A move is neither an add nor an
 * abandonment, so it never touches the shopping history. An unchecked entry
 * merges into the target's unchecked entry with the same name and variant
 * (L4): portions transfer with their origins intact, the scalar fields
 * resolve per-field last-write-wins by fieldTimes, and the source row
 * disappears. Checked entries always transfer whole — they are history.
 */
export async function moveEntryToList(
  database: Database,
  entry: ListEntry,
  targetListId: string,
): Promise<MoveEntryResult> {
  const target =
    entry.checkedAt === null
      ? await findMergeableEntry(database, targetListId, entry.nameNormalized, entry.variant)
      : undefined;
  if (target === undefined) {
    await setEntryList(database, entry.id, targetListId);
    return { entry: { ...entry, listId: targetListId }, merged: false };
  }

  await movePortionsToEntry(database, entry.id, target.id);
  const sourceTimes = parseFieldTimes(entry.fieldTimes);
  const targetTimes = parseFieldTimes(target.fieldTimes);
  const patch: Partial<
    Pick<ListEntry, 'flags' | 'note' | 'categoryId' | 'storeId' | 'fieldTimes'>
  > = {};
  const times = { ...targetTimes };
  for (const field of ['flags', 'note', 'categoryId', 'storeId'] as const) {
    const value = entry[field];
    if (value === null || value === target[field]) {
      continue;
    }
    // The target keeps its value unless the moved entry's is strictly newer;
    // an unset target field adopts the moved value like an add-merge would.
    const newer = (sourceTimes[field] ?? 0) > (targetTimes[field] ?? 0);
    if (target[field] === null || newer) {
      patch[field] = value;
      const stamp = sourceTimes[field];
      if (stamp !== undefined) {
        times[field] = stamp;
      }
    }
  }
  if (Object.keys(patch).length > 0) {
    patch.fieldTimes = JSON.stringify(times);
    await updateListEntry(database, target.id, patch);
  }
  await deleteListEntry(database, entry.id);
  return { entry: { ...target, ...patch }, merged: true };
}

/** An explicit amount edit replaces all portions with one manual portion. */
export async function replaceEntryQuantity(
  database: Database,
  entry: ListEntry,
  userId: string | null,
  quantity: number | null,
  unit: string | undefined,
  count: number | null = null,
): Promise<void> {
  await deletePortionsForEntry(database, entry.id);
  await createEntryPortion(database, {
    entryId: entry.id,
    quantity,
    unit: normalizeOptional(unit),
    count,
    origin: 'manual',
    addedById: userId,
  });
}
