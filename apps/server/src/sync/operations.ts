import type { CatalogIndex } from '@drauf/catalog';
import { ENTRY_FLAGS, ICON_ID_MAX_LENGTH, isValidIconId, splitVariants } from '@drauf/shared';
import type { CategorizeService } from '../categorize/service.js';
import type { Database } from '../db/index.js';
import {
  deleteEntryPortion,
  deleteListEntry,
  getEntryPortion,
  getListEntry,
  getListHouseholdId,
  isCategoryLinkedToList,
  isOperationApplied,
  isStoreLinkedToList,
  listPortionsForEntries,
  markOperationApplied,
  recordCatalogNote,
  recordCatalogVariant,
  recordPurchaseEvent,
  removePurchaseEventForEntry,
  setCatalogUsageCategory,
  setCatalogUsageIcon,
  setCatalogUsageStore,
  setEntryChecked,
  updateEntryPortion,
  updateListEntry,
} from '../db/repositories.js';
import type { EntryPortion, ListEntry } from '../db/schema/types.js';
import {
  addItemToList,
  getEntryView,
  moveEntryToList,
  normalizeItemName,
  replaceEntryQuantity,
} from '../lists/items.js';
import { getListForMember } from '../lists/service.js';
import { parseFieldTimes, stampFieldTimes } from './field-times.js';
import { listTopic, type SyncHub } from './hub.js';

export const OPERATION_TYPES = [
  'entry.add',
  'entry.setFields',
  'entry.check',
  'entry.uncheck',
  'entry.delete',
  'entry.move',
  'portion.set',
  'portion.delete',
] as const;

export type OperationType = (typeof OPERATION_TYPES)[number];

export interface SyncOperation {
  /** Client-generated unique id; replays become no-ops. */
  id: string;
  type: OperationType;
  /** Client wall-clock time of the action (ISO 8601). */
  time: string;
  data: Record<string, unknown>;
}

export interface SyncResult {
  id: string;
  status: 'applied' | 'duplicate' | 'conflict' | 'rejected';
  error?: string;
  entryId?: string;
  /** For entry.add: the portion the operation created (#48). */
  portionId?: string;
}

export { parseFieldTimes, stampFieldTimes } from './field-times.js';

function optionalString(value: unknown, maxLength: number): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new OperationError('invalid_payload');
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

class OperationError extends Error {
  readonly status: 'rejected' | 'conflict';

  constructor(message: string, status: 'rejected' | 'conflict' = 'rejected') {
    super(message);
    this.status = status;
  }
}

interface Context {
  database: Database;
  hub: SyncHub;
  userId: string;
  effectiveTime: number;
  catalog: CatalogIndex | undefined;
  categorize: CategorizeService | undefined;
}

function optionalCount(value: unknown): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 99) {
    throw new OperationError('invalid_payload');
  }
  return value;
}

function requireString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new OperationError('invalid_payload');
  }
  return value;
}

async function requireListAccess(ctx: Context, data: Record<string, unknown>): Promise<string> {
  const listId = requireString(data.listId, 64);
  const list = await getListForMember(ctx.database, listId, ctx.userId);
  if (list === undefined) {
    throw new OperationError('not_found');
  }
  return listId;
}

async function requireEntry(ctx: Context, data: Record<string, unknown>): Promise<ListEntry> {
  const listId = await requireListAccess(ctx, data);
  const entry = await getListEntry(ctx.database, listId, requireString(data.entryId, 64));
  if (entry === undefined) {
    throw new OperationError('not_found');
  }
  return entry;
}

async function publishEntry(
  ctx: Context,
  type: string,
  entry: ListEntry,
  extra: Record<string, unknown> = {},
): Promise<void> {
  ctx.hub.publish(listTopic(entry.listId), {
    type,
    data: { ...(await getEntryView(ctx.database, entry, ctx.catalog)), ...extra },
  });
}

async function applyAdd(ctx: Context, data: Record<string, unknown>): Promise<SyncResult> {
  const listId = await requireListAccess(ctx, data);
  const name = requireString(data.name, 100);
  const quantity = data.quantity === undefined ? undefined : Number(data.quantity);
  if (quantity !== undefined && (!Number.isFinite(quantity) || quantity <= 0)) {
    throw new OperationError('invalid_payload');
  }
  const categoryId = optionalString(data.categoryId, 64) ?? null;
  if (categoryId !== null && !(await isCategoryLinkedToList(ctx.database, listId, categoryId))) {
    throw new OperationError('invalid_category');
  }
  // Absent = the item's remembered store; null or '' = explicitly any store.
  const storeId = data.storeId === null ? null : optionalString(data.storeId, 64);
  if (typeof storeId === 'string' && !(await isStoreLinkedToList(ctx.database, listId, storeId))) {
    throw new OperationError('invalid_store');
  }
  const unit = optionalString(data.unit, 32);
  const count = optionalCount(data.count);
  const variant = optionalString(data.variant, 64);
  const note = optionalString(data.note, 500);
  const { entry, merged, portionId } = await addItemToList(
    ctx.database,
    listId,
    ctx.userId,
    {
      name,
      ...(quantity === undefined ? {} : { quantity }),
      ...(unit == null ? {} : { unit }),
      ...(count === null ? {} : { count }),
      ...(variant == null ? {} : { variant }),
      ...(note == null ? {} : { note }),
      categoryId,
      ...(storeId === undefined ? {} : { storeId }),
    },
    'manual',
    ctx.catalog,
  );
  // Optional third guessing tier, out-of-band (#22); the flag tells
  // clients a guess is running (#60).
  const categorizing =
    entry.categoryId === null &&
    ctx.categorize !== undefined &&
    (await ctx.categorize.schedule(entry));
  await publishEntry(
    ctx,
    merged ? 'entry.updated' : 'entry.created',
    entry,
    categorizing ? { categorizing: true } : {},
  );
  return { id: '', status: 'applied', entryId: entry.id, portionId };
}

async function applySetFields(ctx: Context, data: Record<string, unknown>): Promise<SyncResult> {
  const entry = await requireEntry(ctx, data);
  const fields = data.fields;
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) {
    throw new OperationError('invalid_payload');
  }
  const input = fields as Record<string, unknown>;
  const clocks = parseFieldTimes(entry.fieldTimes);
  const wins = (field: string) => ctx.effectiveTime >= (clocks[field] ?? 0);

  const patch: Parameters<typeof updateListEntry>[2] = {};
  const stamped: string[] = [];
  let lost = false;

  const scalarFields = [
    ['name', 100],
    ['variant', 64],
    ['flags', 128],
    ['note', 500],
    ['categoryId', 64],
    ['storeId', 64],
  ] as const;
  for (const [field, maxLength] of scalarFields) {
    const value = optionalString(input[field], maxLength);
    if (value === undefined) {
      continue;
    }
    if (!wins(field)) {
      lost = true;
      continue;
    }
    if (field === 'name') {
      if (value === null) {
        throw new OperationError('invalid_payload');
      }
      patch.name = value;
      patch.nameNormalized = normalizeItemName(value);
    } else if (field === 'categoryId') {
      if (value !== null && !(await isCategoryLinkedToList(ctx.database, entry.listId, value))) {
        throw new OperationError('invalid_category');
      }
      patch.categoryId = value;
    } else if (field === 'storeId') {
      if (value !== null && !(await isStoreLinkedToList(ctx.database, entry.listId, value))) {
        throw new OperationError('invalid_store');
      }
      patch.storeId = value;
    } else if (field === 'flags') {
      if (
        value !== null &&
        splitVariants(value).some((flag) => !(ENTRY_FLAGS as readonly string[]).includes(flag))
      ) {
        throw new OperationError('invalid_payload');
      }
      patch.flags = value;
    } else {
      patch[field] = value;
    }
    stamped.push(field);
  }

  const hasQuantity =
    input.quantity !== undefined || input.unit !== undefined || input.count !== undefined;
  if (hasQuantity) {
    const quantity =
      input.quantity === undefined || input.quantity === null ? null : Number(input.quantity);
    if (quantity !== null && (!Number.isFinite(quantity) || quantity <= 0)) {
      throw new OperationError('invalid_payload');
    }
    if (wins('quantity')) {
      const unit = optionalString(input.unit, 32);
      const count = optionalCount(input.count);
      await replaceEntryQuantity(
        ctx.database,
        entry,
        ctx.userId,
        quantity,
        unit ?? undefined,
        count,
      );
      stamped.push('quantity');
    } else {
      lost = true;
    }
  }

  // The icon lives on the household's item, not the entry: no per-field
  // clock, the newest replay simply wins ('' clears back to the matcher).
  const icon = optionalString(input.icon, ICON_ID_MAX_LENGTH);
  if (typeof icon === 'string' && !isValidIconId(icon)) {
    throw new OperationError('invalid_payload');
  }
  let iconApplied = false;
  if (icon !== undefined) {
    const householdId = await getListHouseholdId(ctx.database, entry.listId);
    if (householdId !== undefined) {
      await setCatalogUsageIcon(
        ctx.database,
        householdId,
        { name: entry.name, nameNormalized: entry.nameNormalized },
        icon,
      );
      iconApplied = true;
    }
  }

  // "Always buy here" lives on the household item like the icon: no clock,
  // it remembers whatever store the entry ends up with after this op.
  if (input.rememberStore !== undefined && typeof input.rememberStore !== 'boolean') {
    throw new OperationError('invalid_payload');
  }
  const rememberStore = input.rememberStore === true;

  if (stamped.length === 0 && !iconApplied && !rememberStore) {
    return { id: '', status: lost ? 'conflict' : 'rejected', entryId: entry.id };
  }
  if (stamped.length > 0) {
    patch.fieldTimes = stampFieldTimes(entry.fieldTimes, stamped, ctx.effectiveTime);
    await updateListEntry(ctx.database, entry.id, patch);
  }
  if (rememberStore) {
    const householdId = await getListHouseholdId(ctx.database, entry.listId);
    if (householdId !== undefined) {
      await setCatalogUsageStore(
        ctx.database,
        householdId,
        entry.nameNormalized,
        patch.storeId === undefined ? entry.storeId : patch.storeId,
      );
    }
  }
  if (
    patch.categoryId !== undefined ||
    typeof patch.variant === 'string' ||
    typeof patch.note === 'string'
  ) {
    // Applied categories, variants and notes feed the household's memory,
    // also on offline replay — like the online edit does.
    const householdId = await getListHouseholdId(ctx.database, entry.listId);
    if (householdId !== undefined) {
      const nameNormalized = patch.nameNormalized ?? entry.nameNormalized;
      if (patch.categoryId !== undefined) {
        // "Kategorie erfragt": remember the chosen category for next time (K3).
        await setCatalogUsageCategory(ctx.database, householdId, nameNormalized, patch.categoryId);
      }
      if (typeof patch.variant === 'string') {
        await recordCatalogVariant(ctx.database, householdId, nameNormalized, patch.variant);
      }
      if (typeof patch.note === 'string') {
        await recordCatalogNote(ctx.database, householdId, nameNormalized, patch.note);
      }
    }
  }
  await publishEntry(ctx, 'entry.updated', { ...entry, ...patch });
  return { id: '', status: 'applied', entryId: entry.id };
}

async function applyCheck(ctx: Context, data: Record<string, unknown>): Promise<SyncResult> {
  const entry = await requireEntry(ctx, data);
  if (entry.checkedAt !== null) {
    // Already checked: keep the earlier check-off, replay is a no-op.
    return { id: '', status: 'applied', entryId: entry.id };
  }
  const state = { checkedAt: new Date(ctx.effectiveTime), checkedById: ctx.userId };
  await setEntryChecked(ctx.database, entry.id, state);
  // Purchase history (#87): one event per real check-off; the op-id dedup
  // already makes replays no-ops before this point.
  const householdId = await getListHouseholdId(ctx.database, entry.listId);
  if (householdId !== undefined) {
    const view = await getEntryView(ctx.database, { ...entry, ...state }, ctx.catalog);
    const list = await getListForMember(ctx.database, entry.listId, ctx.userId);
    await recordPurchaseEvent(ctx.database, {
      householdId,
      listId: entry.listId,
      entryId: entry.id,
      nameNormalized: entry.nameNormalized,
      name: entry.name,
      quantities: JSON.stringify(view.quantities),
      checkedById: ctx.userId,
      storeId: list?.defaultStoreId ?? null,
      boughtAt: state.checkedAt,
    });
  }
  await publishEntry(ctx, 'entry.checked', { ...entry, ...state });
  return { id: '', status: 'applied', entryId: entry.id };
}

async function applyUncheck(ctx: Context, data: Record<string, unknown>): Promise<SyncResult> {
  const entry = await requireEntry(ctx, data);
  if (entry.checkedAt === null) {
    return { id: '', status: 'applied', entryId: entry.id };
  }
  if (ctx.effectiveTime <= entry.checkedAt.getTime()) {
    // A check-off wins over a concurrent (or stale) uncheck.
    return { id: '', status: 'conflict', entryId: entry.id };
  }
  const state = { checkedAt: null, checkedById: null };
  await setEntryChecked(ctx.database, entry.id, state);
  // The undo removes the purchase event the check-off wrote (#87).
  await removePurchaseEventForEntry(ctx.database, entry.id);
  await publishEntry(ctx, 'entry.unchecked', { ...entry, ...state });
  return { id: '', status: 'applied', entryId: entry.id };
}

/** One portion of an entry, validated to belong to it (nested-id check). */
async function requirePortion(
  ctx: Context,
  entry: ListEntry,
  data: Record<string, unknown>,
): Promise<EntryPortion> {
  const portion = await getEntryPortion(ctx.database, entry.id, requireString(data.portionId, 64));
  if (portion === undefined) {
    throw new OperationError('not_found');
  }
  return portion;
}

/**
 * Replaces one portion's value (#48): quantity, unit and count form one
 * semantic value sharing one clock — absent fields become null, LWW runs
 * against the portion's own updatedAt (createdAt before the first edit).
 */
async function applyPortionSet(ctx: Context, data: Record<string, unknown>): Promise<SyncResult> {
  const entry = await requireEntry(ctx, data);
  const portion = await requirePortion(ctx, entry, data);
  const quantity =
    data.quantity === undefined || data.quantity === null ? null : Number(data.quantity);
  if (quantity !== null && (!Number.isFinite(quantity) || quantity <= 0)) {
    throw new OperationError('invalid_payload');
  }
  const unit = optionalString(data.unit, 32) ?? null;
  const count = optionalCount(data.count);
  const lastWrite = (portion.updatedAt ?? portion.createdAt).getTime();
  if (ctx.effectiveTime < lastWrite) {
    return { id: '', status: 'conflict', entryId: entry.id, portionId: portion.id };
  }
  await updateEntryPortion(ctx.database, portion.id, {
    quantity,
    unit,
    count,
    updatedAt: new Date(ctx.effectiveTime),
  });
  await publishEntry(ctx, 'entry.updated', entry);
  return { id: '', status: 'applied', entryId: entry.id, portionId: portion.id };
}

/**
 * Removes one portion (#48); deleting the last one deletes the entry, the
 * same rule clients apply locally. Replays of already-deleted portions are
 * idempotent like entry.delete.
 */
async function applyPortionDelete(
  ctx: Context,
  data: Record<string, unknown>,
): Promise<SyncResult> {
  const entry = await requireEntry(ctx, data);
  const portionId = requireString(data.portionId, 64);
  const portion = await getEntryPortion(ctx.database, entry.id, portionId);
  if (portion === undefined) {
    return { id: '', status: 'applied', entryId: entry.id, portionId };
  }
  await deleteEntryPortion(ctx.database, portion.id);
  const remaining = await listPortionsForEntries(ctx.database, [entry.id]);
  if (remaining.length === 0) {
    await deleteListEntry(ctx.database, entry.id);
    ctx.hub.publish(listTopic(entry.listId), {
      type: 'entry.deleted',
      data: { id: entry.id, listId: entry.listId },
    });
  } else {
    await publishEntry(ctx, 'entry.updated', entry);
  }
  return { id: '', status: 'applied', entryId: entry.id, portionId };
}

/**
 * Moves an entry to another list, stats-clean (#116): membership is checked
 * on both lists, the shopping history is never touched, and merging on the
 * target follows the add-merge rule (L4).
 */
async function applyMove(ctx: Context, data: Record<string, unknown>): Promise<SyncResult> {
  const entry = await requireEntry(ctx, data);
  const targetListId = requireString(data.targetListId, 64);
  if (targetListId === entry.listId) {
    throw new OperationError('invalid_payload');
  }
  if ((await getListForMember(ctx.database, targetListId, ctx.userId)) === undefined) {
    throw new OperationError('not_found');
  }
  const sourceListId = entry.listId;
  const sourceEntryId = entry.id;
  const { entry: moved, merged } = await moveEntryToList(ctx.database, entry, targetListId);
  ctx.hub.publish(listTopic(sourceListId), {
    type: 'entry.deleted',
    data: { id: sourceEntryId, listId: sourceListId },
  });
  await publishEntry(ctx, merged ? 'entry.updated' : 'entry.created', moved);
  return { id: '', status: 'applied', entryId: moved.id };
}

async function applyDelete(ctx: Context, data: Record<string, unknown>): Promise<SyncResult> {
  const listId = await requireListAccess(ctx, data);
  const entryId = requireString(data.entryId, 64);
  const entry = await getListEntry(ctx.database, listId, entryId);
  if (entry === undefined) {
    // Already gone: deletion is idempotent.
    return { id: '', status: 'applied', entryId };
  }
  await deleteListEntry(ctx.database, entry.id);
  ctx.hub.publish(listTopic(listId), { type: 'entry.deleted', data: { id: entry.id, listId } });
  return { id: '', status: 'applied', entryId: entry.id };
}

async function applyOne(ctx: Context, operation: SyncOperation): Promise<SyncResult> {
  switch (operation.type) {
    case 'entry.add':
      return applyAdd(ctx, operation.data);
    case 'entry.setFields':
      return applySetFields(ctx, operation.data);
    case 'entry.check':
      return applyCheck(ctx, operation.data);
    case 'entry.uncheck':
      return applyUncheck(ctx, operation.data);
    case 'entry.delete':
      return applyDelete(ctx, operation.data);
    case 'entry.move':
      return applyMove(ctx, operation.data);
    case 'portion.set':
      return applyPortionSet(ctx, operation.data);
    case 'portion.delete':
      return applyPortionDelete(ctx, operation.data);
  }
}

/**
 * Applies a client's queued operations in order. Client timestamps decide
 * field-level last-write-wins but are capped at the server clock, so a skewed
 * client cannot claim the future. Conflict outcomes are recorded like applied
 * ones: replaying the same operation id always answers `duplicate`.
 */
export async function applyOperations(
  database: Database,
  hub: SyncHub,
  userId: string,
  operations: SyncOperation[],
  catalog?: CatalogIndex,
  categorize?: CategorizeService,
): Promise<SyncResult[]> {
  const results: SyncResult[] = [];
  for (const operation of operations) {
    if (await isOperationApplied(database, operation.id)) {
      results.push({ id: operation.id, status: 'duplicate' });
      continue;
    }
    const clientTime = Date.parse(operation.time);
    const ctx: Context = {
      database,
      hub,
      userId,
      catalog,
      categorize,
      effectiveTime: Math.min(Number.isNaN(clientTime) ? Date.now() : clientTime, Date.now()),
    };
    let result: SyncResult;
    try {
      result = { ...(await applyOne(ctx, operation)), id: operation.id };
    } catch (err) {
      result = {
        id: operation.id,
        status: err instanceof OperationError ? err.status : 'rejected',
        error: err instanceof OperationError ? err.message : 'internal_error',
      };
    }
    if (result.status !== 'rejected') {
      if (!(await markOperationApplied(database, operation.id, userId))) {
        result = { id: operation.id, status: 'duplicate' };
      }
    }
    results.push(result);
  }
  return results;
}
