import { sameVariant, splitVariants } from '@drauf/shared';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, like, lt, lte } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { newId } from './ids.js';
import type { Database } from './index.js';
import type * as pgSchema from './schema/pg.js';
import type {
  ApiToken,
  CatalogUsage,
  Category,
  EntryPortion,
  Household,
  HouseholdMember,
  InstanceSetting,
  List,
  ListEntry,
  ListMember,
  LoginCode,
  MealSlot,
  OidcTransaction,
  PlanEntry,
  PortionOrigin,
  PurchaseEvent,
  RefreshToken,
  RemoteDevice,
  RemoteInstance,
  Store,
  User,
  UserIdentity,
} from './schema/types.js';

/**
 * Types queries against the Postgres schema while executing them on the
 * connection's actual dialect objects. This is safe because both schemas are
 * kept structurally identical (enforced at compile time in schema/types.ts)
 * and every repository function runs against both dialects in the tests.
 */
function unwrap(database: Database): { db: NodePgDatabase<typeof pgSchema>; t: typeof pgSchema } {
  return {
    db: database.db as NodePgDatabase<typeof pgSchema>,
    t: database.schema as typeof pgSchema,
  };
}

export async function createUser(
  database: Database,
  input: {
    username: string;
    displayName: string;
    passwordHash?: string | null;
    isAdmin?: boolean;
  },
): Promise<User> {
  const { db, t } = unwrap(database);
  const user: User = {
    id: newId(),
    username: input.username,
    displayName: input.displayName,
    passwordHash: input.passwordHash ?? null,
    isAdmin: input.isAdmin ?? false,
    failedLogins: 0,
    lockedUntil: null,
    createdAt: new Date(),
    avatarKey: null,
  };
  await db.insert(t.users).values(user);
  return user;
}

export async function getUserById(database: Database, id: string): Promise<User | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db.select().from(t.users).where(eq(t.users.id, id));
  return rows[0];
}

export async function getUserByUsername(
  database: Database,
  username: string,
): Promise<User | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db.select().from(t.users).where(eq(t.users.username, username));
  return rows[0];
}

export async function listUsers(database: Database): Promise<User[]> {
  const { db, t } = unwrap(database);
  return db.select().from(t.users).orderBy(asc(t.users.createdAt));
}

export async function countUsers(database: Database): Promise<number> {
  const { db, t } = unwrap(database);
  const rows = await db.select({ id: t.users.id }).from(t.users);
  return rows.length;
}

export async function getUserByAvatarKey(
  database: Database,
  avatarKey: string,
): Promise<User | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db.select().from(t.users).where(eq(t.users.avatarKey, avatarKey));
  return rows[0];
}

export async function setUserAvatarKey(
  database: Database,
  userId: string,
  avatarKey: string | null,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.users).set({ avatarKey }).where(eq(t.users.id, userId));
}

export async function updateUserDisplayName(
  database: Database,
  userId: string,
  displayName: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.users).set({ displayName }).where(eq(t.users.id, userId));
}

export async function updateUserPassword(
  database: Database,
  userId: string,
  passwordHash: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.users).set({ passwordHash }).where(eq(t.users.id, userId));
}

export async function updateUserLoginState(
  database: Database,
  userId: string,
  state: { failedLogins: number; lockedUntil: Date | null },
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.users).set(state).where(eq(t.users.id, userId));
}

export async function createRefreshToken(
  database: Database,
  input: { userId: string; tokenHash: string; deviceName: string | null; expiresAt: Date },
): Promise<RefreshToken> {
  const { db, t } = unwrap(database);
  const now = new Date();
  const token: RefreshToken = { id: newId(), createdAt: now, lastUsedAt: now, ...input };
  await db.insert(t.refreshTokens).values(token);
  return token;
}

export async function getRefreshTokenByHash(
  database: Database,
  tokenHash: string,
): Promise<RefreshToken | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.refreshTokens)
    .where(eq(t.refreshTokens.tokenHash, tokenHash));
  return rows[0];
}

export async function deleteRefreshToken(database: Database, id: string): Promise<void> {
  const { db, t } = unwrap(database);
  await db.delete(t.refreshTokens).where(eq(t.refreshTokens.id, id));
}

export async function listRefreshTokensByUser(
  database: Database,
  userId: string,
): Promise<RefreshToken[]> {
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.refreshTokens)
    .where(eq(t.refreshTokens.userId, userId))
    .orderBy(asc(t.refreshTokens.createdAt));
}

export async function createApiToken(
  database: Database,
  input: { userId: string; name: string; tokenHash: string; scopes: string },
): Promise<ApiToken> {
  const { db, t } = unwrap(database);
  const token: ApiToken = { id: newId(), createdAt: new Date(), lastUsedAt: null, ...input };
  await db.insert(t.apiTokens).values(token);
  return token;
}

export async function listApiTokensByUser(database: Database, userId: string): Promise<ApiToken[]> {
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.apiTokens)
    .where(eq(t.apiTokens.userId, userId))
    .orderBy(asc(t.apiTokens.createdAt));
}

export async function getApiTokenByHash(
  database: Database,
  tokenHash: string,
): Promise<ApiToken | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db.select().from(t.apiTokens).where(eq(t.apiTokens.tokenHash, tokenHash));
  return rows[0];
}

/** Scoped to the owner so one user can never revoke another user's token. */
export async function deleteApiToken(
  database: Database,
  userId: string,
  id: string,
): Promise<boolean> {
  const { db, t } = unwrap(database);
  const owned = and(eq(t.apiTokens.id, id), eq(t.apiTokens.userId, userId));
  const rows = await db.select({ id: t.apiTokens.id }).from(t.apiTokens).where(owned);
  if (rows.length === 0) {
    return false;
  }
  await db.delete(t.apiTokens).where(owned);
  return true;
}

export async function touchApiToken(database: Database, id: string, when: Date): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.apiTokens).set({ lastUsedAt: when }).where(eq(t.apiTokens.id, id));
}

export async function createHousehold(
  database: Database,
  input: { id?: string; name: string; isDefault: boolean },
): Promise<Household> {
  const { db, t } = unwrap(database);
  const household: Household = {
    id: input.id ?? newId(),
    name: input.name,
    isDefault: input.isDefault,
    staples: null,
    createdAt: new Date(),
  };
  await db.insert(t.households).values(household);
  return household;
}

/** Saves the household's staples list as JSON; null restores the defaults. */
export async function updateHouseholdStaples(
  database: Database,
  householdId: string,
  staples: string[] | null,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db
    .update(t.households)
    .set({ staples: staples === null ? null : JSON.stringify(staples) })
    .where(eq(t.households.id, householdId));
}

export async function getDefaultHousehold(database: Database): Promise<Household | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db.select().from(t.households).where(eq(t.households.isDefault, true));
  return rows[0];
}

export async function addHouseholdMember(
  database: Database,
  householdId: string,
  userId: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.insert(t.householdMembers).values({ householdId, userId, createdAt: new Date() });
}

export async function listHouseholdMembers(
  database: Database,
  householdId: string,
): Promise<HouseholdMember[]> {
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.householdMembers)
    .where(eq(t.householdMembers.householdId, householdId))
    .orderBy(asc(t.householdMembers.createdAt));
}

export async function createUserIdentity(
  database: Database,
  input: { userId: string; issuer: string; subject: string },
): Promise<UserIdentity> {
  const { db, t } = unwrap(database);
  const identity: UserIdentity = { id: newId(), createdAt: new Date(), ...input };
  await db.insert(t.userIdentities).values(identity);
  return identity;
}

export async function getUserIdentity(
  database: Database,
  issuer: string,
  subject: string,
): Promise<UserIdentity | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.userIdentities)
    .where(and(eq(t.userIdentities.issuer, issuer), eq(t.userIdentities.subject, subject)));
  return rows[0];
}

export async function createOidcTransaction(
  database: Database,
  transaction: OidcTransaction,
): Promise<void> {
  const { db, t } = unwrap(database);
  // Opportunistic cleanup keeps the table from accumulating abandoned rows.
  await db.delete(t.oidcTransactions).where(lt(t.oidcTransactions.expiresAt, new Date()));
  await db.insert(t.oidcTransactions).values(transaction);
}

/** Returns and deletes the transaction: every state value is usable once. */
export async function consumeOidcTransaction(
  database: Database,
  state: string,
): Promise<OidcTransaction | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.oidcTransactions)
    .where(eq(t.oidcTransactions.state, state));
  const transaction = rows[0];
  if (transaction === undefined) {
    return undefined;
  }
  await db.delete(t.oidcTransactions).where(eq(t.oidcTransactions.state, state));
  return transaction.expiresAt > new Date() ? transaction : undefined;
}

export async function createLoginCode(
  database: Database,
  input: { codeHash: string; userId: string; deviceName: string | null; expiresAt: Date },
): Promise<LoginCode> {
  const { db, t } = unwrap(database);
  await db.delete(t.loginCodes).where(lt(t.loginCodes.expiresAt, new Date()));
  const code: LoginCode = { id: newId(), createdAt: new Date(), ...input };
  await db.insert(t.loginCodes).values(code);
  return code;
}

/** Returns and deletes the login code: single use. */
export async function consumeLoginCode(
  database: Database,
  codeHash: string,
): Promise<LoginCode | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db.select().from(t.loginCodes).where(eq(t.loginCodes.codeHash, codeHash));
  const code = rows[0];
  if (code === undefined) {
    return undefined;
  }
  await db.delete(t.loginCodes).where(eq(t.loginCodes.id, code.id));
  return code.expiresAt > new Date() ? code : undefined;
}

export async function setUserAdmin(
  database: Database,
  userId: string,
  isAdmin: boolean,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.users).set({ isAdmin }).where(eq(t.users.id, userId));
}

export async function createList(
  database: Database,
  input: { name: string; icon: string | null; color: string | null; ownerId: string },
): Promise<List> {
  const { db, t } = unwrap(database);
  const list: List = {
    id: newId(),
    archived: false,
    defaultStoreId: null,
    createdAt: new Date(),
    ...input,
  };
  await db.insert(t.lists).values(list);
  return list;
}

export async function getListById(database: Database, id: string): Promise<List | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db.select().from(t.lists).where(eq(t.lists.id, id));
  return rows[0];
}

/** All lists the user is a member of, oldest first. */
export async function listListsForUser(database: Database, userId: string): Promise<List[]> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ list: t.lists })
    .from(t.listMembers)
    .innerJoin(t.lists, eq(t.listMembers.listId, t.lists.id))
    .where(eq(t.listMembers.userId, userId))
    .orderBy(asc(t.lists.createdAt));
  return rows.map((row) => row.list);
}

/** Every list attached to the household (n:m), archived ones included. */
export async function listHouseholdLists(database: Database, householdId: string): Promise<List[]> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ list: t.lists })
    .from(t.listHouseholds)
    .innerJoin(t.lists, eq(t.listHouseholds.listId, t.lists.id))
    .where(eq(t.listHouseholds.householdId, householdId))
    .orderBy(asc(t.lists.createdAt));
  return rows.map((row) => row.list);
}

export async function updateList(
  database: Database,
  id: string,
  patch: Partial<Pick<List, 'name' | 'icon' | 'color' | 'archived' | 'defaultStoreId'>>,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.lists).set(patch).where(eq(t.lists.id, id));
}

export async function deleteList(database: Database, id: string): Promise<void> {
  const { db, t } = unwrap(database);
  await db.delete(t.lists).where(eq(t.lists.id, id));
}

export async function addListHousehold(
  database: Database,
  listId: string,
  householdId: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.insert(t.listHouseholds).values({ listId, householdId, createdAt: new Date() });
}

export async function addListMember(
  database: Database,
  listId: string,
  userId: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db
    .insert(t.listMembers)
    .values({ listId, userId, createdAt: new Date() })
    .onConflictDoNothing();
}

export async function removeListMember(
  database: Database,
  listId: string,
  userId: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db
    .delete(t.listMembers)
    .where(and(eq(t.listMembers.listId, listId), eq(t.listMembers.userId, userId)));
}

export async function getListMember(
  database: Database,
  listId: string,
  userId: string,
): Promise<ListMember | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.listMembers)
    .where(and(eq(t.listMembers.listId, listId), eq(t.listMembers.userId, userId)));
  return rows[0];
}

export interface ListMemberUser {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

function withAvatarUrl(rows: (Omit<ListMemberUser, 'avatarUrl'> & { avatarKey: string | null })[]) {
  return rows.map(({ avatarKey, ...rest }) => ({
    ...rest,
    avatarUrl: avatarKey === null ? null : `/avatars/${avatarKey}`,
  }));
}

export async function listHouseholdMemberUsers(
  database: Database,
  householdId: string,
): Promise<ListMemberUser[]> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({
      userId: t.householdMembers.userId,
      username: t.users.username,
      displayName: t.users.displayName,
      avatarKey: t.users.avatarKey,
    })
    .from(t.householdMembers)
    .innerJoin(t.users, eq(t.householdMembers.userId, t.users.id))
    .where(eq(t.householdMembers.householdId, householdId))
    .orderBy(asc(t.householdMembers.createdAt));
  return withAvatarUrl(rows);
}

export async function listListMemberUsers(
  database: Database,
  listId: string,
): Promise<ListMemberUser[]> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({
      userId: t.listMembers.userId,
      username: t.users.username,
      displayName: t.users.displayName,
      avatarKey: t.users.avatarKey,
    })
    .from(t.listMembers)
    .innerJoin(t.users, eq(t.listMembers.userId, t.users.id))
    .where(eq(t.listMembers.listId, listId))
    .orderBy(asc(t.listMembers.createdAt));
  return withAvatarUrl(rows);
}

/** Open (unchecked) entry names per list, oldest first — for overview rows. */
export async function listOpenEntryNames(
  database: Database,
  listIds: string[],
): Promise<Array<{ listId: string; name: string }>> {
  if (listIds.length === 0) {
    return [];
  }
  const { db, t } = unwrap(database);
  return (
    db
      .select({ listId: t.listEntries.listId, name: t.listEntries.name })
      .from(t.listEntries)
      .where(and(inArray(t.listEntries.listId, listIds), isNull(t.listEntries.checkedAt)))
      // The id breaks createdAt ties (same-millisecond adds) deterministically.
      .orderBy(asc(t.listEntries.createdAt), asc(t.listEntries.id))
  );
}

export async function createListEntry(
  database: Database,
  input: {
    listId: string;
    name: string;
    nameNormalized: string;
    variant: string | null;
    note: string | null;
    categoryId: string | null;
    storeId: string | null;
  },
): Promise<ListEntry> {
  const { db, t } = unwrap(database);
  const entry: ListEntry = {
    id: newId(),
    flags: null,
    fieldTimes: null,
    checkedAt: null,
    checkedById: null,
    createdAt: new Date(),
    ...input,
  };
  await db.insert(t.listEntries).values(entry);
  return entry;
}

/** Scoped by list id so callers cannot reach entries of foreign lists. */
export async function getListEntry(
  database: Database,
  listId: string,
  entryId: string,
): Promise<ListEntry | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.listEntries)
    .where(and(eq(t.listEntries.id, entryId), eq(t.listEntries.listId, listId)));
  return rows[0];
}

/** The unchecked entry a new addition of the same item merges into, if any. */
export async function findMergeableEntry(
  database: Database,
  listId: string,
  nameNormalized: string,
  variant: string | null,
): Promise<ListEntry | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.listEntries)
    .where(
      and(
        eq(t.listEntries.listId, listId),
        eq(t.listEntries.nameNormalized, nameNormalized),
        isNull(t.listEntries.checkedAt),
      ),
    );
  // Same modifiers in any order or case are the same variant.
  return rows.find((row) => sameVariant(row.variant, variant));
}

export async function listEntriesForList(database: Database, listId: string): Promise<ListEntry[]> {
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.listEntries)
    .where(eq(t.listEntries.listId, listId))
    .orderBy(asc(t.listEntries.createdAt));
}

export async function updateListEntry(
  database: Database,
  entryId: string,
  patch: Partial<
    Pick<
      ListEntry,
      | 'name'
      | 'nameNormalized'
      | 'variant'
      | 'flags'
      | 'note'
      | 'categoryId'
      | 'storeId'
      | 'fieldTimes'
    >
  >,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.listEntries).set(patch).where(eq(t.listEntries.id, entryId));
}

export async function setEntryChecked(
  database: Database,
  entryId: string,
  checked: { checkedAt: Date | null; checkedById: string | null },
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.listEntries).set(checked).where(eq(t.listEntries.id, entryId));
}

/** Reassigns an entry to another list wholesale (entry.move without merge). */
export async function setEntryList(
  database: Database,
  entryId: string,
  listId: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.listEntries).set({ listId }).where(eq(t.listEntries.id, entryId));
}

/** Transfers all portions of one entry to another (entry.move with merge). */
export async function movePortionsToEntry(
  database: Database,
  fromEntryId: string,
  toEntryId: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db
    .update(t.entryPortions)
    .set({ entryId: toEntryId })
    .where(eq(t.entryPortions.entryId, fromEntryId));
}

export async function deleteListEntry(database: Database, entryId: string): Promise<void> {
  const { db, t } = unwrap(database);
  await db.delete(t.listEntries).where(eq(t.listEntries.id, entryId));
}

export async function createEntryPortion(
  database: Database,
  input: {
    entryId: string;
    quantity: number | null;
    unit: string | null;
    count: number | null;
    origin: PortionOrigin;
    /** Recipe provenance snapshot (#117); recipe-origin portions only. */
    sourceTitle?: string | null | undefined;
    sourceDate?: string | null | undefined;
    addedById: string | null;
  },
): Promise<EntryPortion> {
  const { db, t } = unwrap(database);
  const portion: EntryPortion = {
    id: newId(),
    entryId: input.entryId,
    quantity: input.quantity,
    unit: input.unit,
    count: input.count,
    origin: input.origin,
    sourceTitle: input.sourceTitle ?? null,
    sourceDate: input.sourceDate ?? null,
    addedById: input.addedById,
    createdAt: new Date(),
    updatedAt: null,
  };
  await db.insert(t.entryPortions).values(portion);
  return portion;
}

export async function listPortionsForEntries(
  database: Database,
  entryIds: string[],
): Promise<EntryPortion[]> {
  if (entryIds.length === 0) {
    return [];
  }
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.entryPortions)
    .where(inArray(t.entryPortions.entryId, entryIds))
    .orderBy(asc(t.entryPortions.createdAt));
}

export async function getEntryPortion(
  database: Database,
  entryId: string,
  portionId: string,
): Promise<EntryPortion | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.entryPortions)
    .where(and(eq(t.entryPortions.id, portionId), eq(t.entryPortions.entryId, entryId)));
  return rows[0];
}

/** Replaces one portion's value; the three fields share one clock (#48). */
export async function updateEntryPortion(
  database: Database,
  portionId: string,
  patch: Pick<EntryPortion, 'quantity' | 'unit' | 'count' | 'updatedAt'>,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.entryPortions).set(patch).where(eq(t.entryPortions.id, portionId));
}

export async function deleteEntryPortion(database: Database, portionId: string): Promise<void> {
  const { db, t } = unwrap(database);
  await db.delete(t.entryPortions).where(eq(t.entryPortions.id, portionId));
}

export async function deletePortionsForEntry(database: Database, entryId: string): Promise<void> {
  const { db, t } = unwrap(database);
  await db.delete(t.entryPortions).where(eq(t.entryPortions.entryId, entryId));
}

export async function isHouseholdMember(
  database: Database,
  householdId: string,
  userId: string,
): Promise<boolean> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ userId: t.householdMembers.userId })
    .from(t.householdMembers)
    .where(
      and(eq(t.householdMembers.householdId, householdId), eq(t.householdMembers.userId, userId)),
    );
  return rows.length > 0;
}

export async function createCategory(
  database: Database,
  input: { householdId: string; key: string | null; name: string; sortOrder: number },
): Promise<Category> {
  const { db, t } = unwrap(database);
  // No stored icon at creation: base categories resolve their default at
  // read time, household-created ones start without one (#71).
  const category: Category = { id: newId(), createdAt: new Date(), icon: null, ...input };
  await db.insert(t.categories).values(category);
  return category;
}

export async function listCategories(database: Database, householdId: string): Promise<Category[]> {
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.categories)
    .where(eq(t.categories.householdId, householdId))
    .orderBy(asc(t.categories.sortOrder), asc(t.categories.createdAt));
}

/** Scoped by household so callers cannot reach foreign categories. */
export async function getCategory(
  database: Database,
  householdId: string,
  categoryId: string,
): Promise<Category | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.categories)
    .where(and(eq(t.categories.id, categoryId), eq(t.categories.householdId, householdId)));
  return rows[0];
}

export async function updateCategory(
  database: Database,
  categoryId: string,
  patch: Partial<Pick<Category, 'name' | 'icon' | 'sortOrder'>>,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.categories).set(patch).where(eq(t.categories.id, categoryId));
}

export async function deleteCategory(database: Database, categoryId: string): Promise<void> {
  const { db, t } = unwrap(database);
  await db.delete(t.categories).where(eq(t.categories.id, categoryId));
}

export async function createStore(
  database: Database,
  input: { householdId: string; name: string },
): Promise<Store> {
  const { db, t } = unwrap(database);
  const store: Store = { id: newId(), createdAt: new Date(), ...input };
  await db.insert(t.stores).values(store);
  return store;
}

export async function listStores(database: Database, householdId: string): Promise<Store[]> {
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.stores)
    .where(eq(t.stores.householdId, householdId))
    .orderBy(asc(t.stores.createdAt));
}

/** Scoped by household so callers cannot reach foreign stores. */
export async function getStore(
  database: Database,
  householdId: string,
  storeId: string,
): Promise<Store | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.stores)
    .where(and(eq(t.stores.id, storeId), eq(t.stores.householdId, householdId)));
  return rows[0];
}

export async function updateStore(
  database: Database,
  storeId: string,
  patch: Partial<Pick<Store, 'name'>>,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.stores).set(patch).where(eq(t.stores.id, storeId));
}

export async function deleteStore(database: Database, storeId: string): Promise<void> {
  const { db, t } = unwrap(database);
  await db.delete(t.stores).where(eq(t.stores.id, storeId));
}

/** Replaces the store's category order with the given sequence. */
export async function replaceStoreCategoryOrder(
  database: Database,
  storeId: string,
  categoryIds: string[],
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.delete(t.storeCategories).where(eq(t.storeCategories.storeId, storeId));
  if (categoryIds.length > 0) {
    await db
      .insert(t.storeCategories)
      .values(categoryIds.map((categoryId, position) => ({ storeId, categoryId, position })));
  }
}

export async function getStoreCategoryOrder(
  database: Database,
  storeId: string,
): Promise<string[]> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ categoryId: t.storeCategories.categoryId })
    .from(t.storeCategories)
    .where(eq(t.storeCategories.storeId, storeId))
    .orderBy(asc(t.storeCategories.position));
  return rows.map((row) => row.categoryId);
}

/** Replaces the set of categories a store does not carry (#115). */
export async function replaceStoreExcludedCategories(
  database: Database,
  storeId: string,
  categoryIds: string[],
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.delete(t.storeExcludedCategories).where(eq(t.storeExcludedCategories.storeId, storeId));
  if (categoryIds.length > 0) {
    await db
      .insert(t.storeExcludedCategories)
      .values(categoryIds.map((categoryId) => ({ storeId, categoryId })));
  }
}

export async function getStoreExcludedCategories(
  database: Database,
  storeId: string,
): Promise<string[]> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ categoryId: t.storeExcludedCategories.categoryId })
    .from(t.storeExcludedCategories)
    .where(eq(t.storeExcludedCategories.storeId, storeId))
    .orderBy(asc(t.storeExcludedCategories.categoryId));
  return rows.map((row) => row.categoryId);
}

/** One purchase event per check-off (#87). */
export async function recordPurchaseEvent(
  database: Database,
  input: Omit<PurchaseEvent, 'id'>,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.insert(t.purchaseEvents).values({ id: newId(), ...input });
}

/** The undo path: unchecking removes the entry's latest purchase event. */
export async function removePurchaseEventForEntry(
  database: Database,
  entryId: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ id: t.purchaseEvents.id })
    .from(t.purchaseEvents)
    .where(eq(t.purchaseEvents.entryId, entryId))
    .orderBy(desc(t.purchaseEvents.boughtAt))
    .limit(1);
  const latest = rows[0];
  if (latest !== undefined) {
    await db.delete(t.purchaseEvents).where(eq(t.purchaseEvents.id, latest.id));
  }
}

/** All purchase timestamps of one item, oldest first. */
export async function listPurchaseTimes(
  database: Database,
  householdId: string,
  nameNormalized: string,
): Promise<Date[]> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ boughtAt: t.purchaseEvents.boughtAt })
    .from(t.purchaseEvents)
    .where(
      and(
        eq(t.purchaseEvents.householdId, householdId),
        eq(t.purchaseEvents.nameNormalized, nameNormalized),
      ),
    )
    .orderBy(asc(t.purchaseEvents.boughtAt));
  return rows.map((row) => row.boughtAt);
}

/** The household's whole purchase history, for the JSON export. */
export async function listPurchaseEvents(
  database: Database,
  householdId: string,
): Promise<PurchaseEvent[]> {
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.purchaseEvents)
    .where(eq(t.purchaseEvents.householdId, householdId))
    .orderBy(asc(t.purchaseEvents.boughtAt));
}

export async function createMealSlot(
  database: Database,
  input: { householdId: string; name: string; sortOrder: number },
): Promise<MealSlot> {
  const { db, t } = unwrap(database);
  const slot: MealSlot = { id: newId(), createdAt: new Date(), ...input };
  await db.insert(t.mealSlots).values(slot);
  return slot;
}

export async function listMealSlots(database: Database, householdId: string): Promise<MealSlot[]> {
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.mealSlots)
    .where(eq(t.mealSlots.householdId, householdId))
    .orderBy(asc(t.mealSlots.sortOrder), asc(t.mealSlots.createdAt));
}

/** Scoped by household so callers cannot reach foreign slots. */
export async function getMealSlot(
  database: Database,
  householdId: string,
  slotId: string,
): Promise<MealSlot | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.mealSlots)
    .where(and(eq(t.mealSlots.id, slotId), eq(t.mealSlots.householdId, householdId)));
  return rows[0];
}

export async function updateMealSlot(
  database: Database,
  slotId: string,
  patch: Partial<Pick<MealSlot, 'name' | 'sortOrder'>>,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.mealSlots).set(patch).where(eq(t.mealSlots.id, slotId));
}

export async function deleteMealSlot(database: Database, slotId: string): Promise<void> {
  const { db, t } = unwrap(database);
  await db.delete(t.mealSlots).where(eq(t.mealSlots.id, slotId));
}

export async function createPlanEntry(
  database: Database,
  input: {
    householdId: string;
    date: string;
    slotId: string | null;
    text: string | null;
    link: string | null;
    imageUrl: string | null;
    cookId: string | null;
  },
): Promise<PlanEntry> {
  const { db, t } = unwrap(database);
  const entry: PlanEntry = { id: newId(), createdAt: new Date(), ...input };
  await db.insert(t.planEntries).values(entry);
  return entry;
}

/** Scoped by household so callers cannot reach foreign plan entries. */
export async function getPlanEntry(
  database: Database,
  householdId: string,
  entryId: string,
): Promise<PlanEntry | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.planEntries)
    .where(and(eq(t.planEntries.id, entryId), eq(t.planEntries.householdId, householdId)));
  return rows[0];
}

export async function listPlanEntries(
  database: Database,
  householdId: string,
  from: string,
  to: string,
): Promise<PlanEntry[]> {
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.planEntries)
    .where(
      and(
        eq(t.planEntries.householdId, householdId),
        gte(t.planEntries.date, from),
        lte(t.planEntries.date, to),
      ),
    )
    .orderBy(asc(t.planEntries.date), asc(t.planEntries.createdAt));
}

/** The household's whole plan, for the JSON export. */
export async function listAllPlanEntries(
  database: Database,
  householdId: string,
): Promise<PlanEntry[]> {
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.planEntries)
    .where(eq(t.planEntries.householdId, householdId))
    .orderBy(asc(t.planEntries.date), asc(t.planEntries.createdAt));
}

/**
 * Titled plan entries up to a date, newest first — the raw material for the
 * cooked-recipes memory (#88). Link-only entries without a title carry
 * nothing a type-ahead could show and are left out.
 */
export async function listCookedPlanEntries(
  database: Database,
  householdId: string,
  until: string,
): Promise<Array<Pick<PlanEntry, 'text' | 'link' | 'imageUrl' | 'date'>>> {
  const { db, t } = unwrap(database);
  return db
    .select({
      text: t.planEntries.text,
      link: t.planEntries.link,
      imageUrl: t.planEntries.imageUrl,
      date: t.planEntries.date,
    })
    .from(t.planEntries)
    .where(
      and(
        eq(t.planEntries.householdId, householdId),
        isNotNull(t.planEntries.text),
        lte(t.planEntries.date, until),
      ),
    )
    .orderBy(desc(t.planEntries.date), desc(t.planEntries.createdAt));
}

export async function updatePlanEntry(
  database: Database,
  entryId: string,
  patch: Partial<Pick<PlanEntry, 'date' | 'slotId' | 'text' | 'link' | 'imageUrl' | 'cookId'>>,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.planEntries).set(patch).where(eq(t.planEntries.id, entryId));
}

export async function deletePlanEntry(database: Database, entryId: string): Promise<void> {
  const { db, t } = unwrap(database);
  await db.delete(t.planEntries).where(eq(t.planEntries.id, entryId));
}

export async function listInstanceSettings(database: Database): Promise<InstanceSetting[]> {
  const { db, t } = unwrap(database);
  return db.select().from(t.instanceSettings);
}

export async function upsertInstanceSetting(
  database: Database,
  key: string,
  value: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db
    .insert(t.instanceSettings)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: t.instanceSettings.key,
      set: { value, updatedAt: new Date() },
    });
}

/** Records a processed sync operation id; returns false when it was already known. */
export async function markOperationApplied(
  database: Database,
  operationId: string,
  userId: string,
): Promise<boolean> {
  const { db, t } = unwrap(database);
  try {
    await db.insert(t.appliedOperations).values({
      id: operationId,
      userId,
      appliedAt: new Date(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function isOperationApplied(
  database: Database,
  operationId: string,
): Promise<boolean> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ id: t.appliedOperations.id })
    .from(t.appliedOperations)
    .where(eq(t.appliedOperations.id, operationId));
  return rows.length > 0;
}

/** The household a list is attached to (the default household in the MVP). */
export async function getListHouseholdId(
  database: Database,
  listId: string,
): Promise<string | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ householdId: t.listHouseholds.householdId })
    .from(t.listHouseholds)
    .where(eq(t.listHouseholds.listId, listId));
  return rows[0]?.householdId;
}

/** Bumps the household's shopping history for an item (K4 learning). */
/** How many recently used modifiers are kept per item for the custom chips. */
const MAX_LEARNED_VARIANTS = 8;

/** Parses the stored JSON list of recently used variants. */
export function parseVariants(raw: string | null): string[] {
  if (raw === null) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : [];
  } catch {
    return [];
  }
}

/**
 * A variant can hold several modifiers ("Bio, Festkochend"); each one is
 * learned on its own, newest first, so chips offer them independently.
 */
function pushVariant(raw: string | null, variant: string): string {
  let next = parseVariants(raw);
  for (const modifier of splitVariants(variant).reverse()) {
    next = [modifier, ...next.filter((value) => value !== modifier)];
  }
  return JSON.stringify(next.slice(0, MAX_LEARNED_VARIANTS));
}

export async function recordCatalogUsage(
  database: Database,
  householdId: string,
  input: {
    name: string;
    nameNormalized: string;
    quantity: number | null;
    unit: string | null;
    count: number | null;
    variant: string | null;
    note: string | null;
    categoryId: string | null;
  },
): Promise<void> {
  const { db, t } = unwrap(database);
  const key = and(
    eq(t.catalogUsage.householdId, householdId),
    eq(t.catalogUsage.nameNormalized, input.nameNormalized),
  );
  const existing = (await db.select().from(t.catalogUsage).where(key))[0];
  const now = new Date();
  if (existing === undefined) {
    await db.insert(t.catalogUsage).values({
      householdId,
      nameNormalized: input.nameNormalized,
      name: input.name,
      count: 1,
      categoryId: input.categoryId,
      lastQuantity: input.quantity,
      lastUnit: input.unit,
      lastCount: input.count,
      lastVariant: input.variant,
      lastNote: input.note,
      variants: input.variant === null ? null : pushVariant(null, input.variant),
      updatedAt: now,
    });
  } else {
    await db
      .update(t.catalogUsage)
      .set({
        name: input.name,
        count: existing.count + 1,
        // A learned category survives adds without one.
        categoryId: input.categoryId ?? existing.categoryId,
        lastQuantity: input.quantity,
        lastUnit: input.unit,
        lastCount: input.count,
        lastVariant: input.variant,
        // A note-less add keeps the remembered note (notes stay suggestions).
        lastNote: input.note ?? existing.lastNote,
        // Used variants accumulate; adds without one keep the learned list.
        variants:
          input.variant === null
            ? existing.variants
            : pushVariant(existing.variants, input.variant),
        updatedAt: now,
      })
      .where(key);
  }
}

/** The household's history row for one normalized item name, if any. */
/** The household's whole shopping history/learning, for the JSON export. */
export async function listCatalogUsage(
  database: Database,
  householdId: string,
): Promise<CatalogUsage[]> {
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.catalogUsage)
    .where(eq(t.catalogUsage.householdId, householdId))
    .orderBy(asc(t.catalogUsage.nameNormalized));
}

export async function getCatalogUsage(
  database: Database,
  householdId: string,
  nameNormalized: string,
): Promise<CatalogUsage | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select()
    .from(t.catalogUsage)
    .where(
      and(
        eq(t.catalogUsage.householdId, householdId),
        eq(t.catalogUsage.nameNormalized, nameNormalized),
      ),
    );
  return rows[0];
}

/** Remembers a variant applied after the add (chips, edits), if a row exists. */
export async function recordCatalogVariant(
  database: Database,
  householdId: string,
  nameNormalized: string,
  variant: string,
): Promise<void> {
  const existing = await getCatalogUsage(database, householdId, nameNormalized);
  if (existing === undefined) {
    return;
  }
  const { db, t } = unwrap(database);
  await db
    .update(t.catalogUsage)
    .set({ lastVariant: variant, variants: pushVariant(existing.variants, variant) })
    .where(
      and(
        eq(t.catalogUsage.householdId, householdId),
        eq(t.catalogUsage.nameNormalized, nameNormalized),
      ),
    );
}

/** Remembers a note applied after the add (editor, sync), if a row exists. */
export async function recordCatalogNote(
  database: Database,
  householdId: string,
  nameNormalized: string,
  note: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db
    .update(t.catalogUsage)
    .set({ lastNote: note })
    .where(
      and(
        eq(t.catalogUsage.householdId, householdId),
        eq(t.catalogUsage.nameNormalized, nameNormalized),
      ),
    );
}

/** Remembers the icon picked for an item (null = back to the catalogue match). */
export async function setCatalogUsageIcon(
  database: Database,
  householdId: string,
  item: { name: string; nameNormalized: string },
  icon: string | null,
): Promise<void> {
  const { db, t } = unwrap(database);
  const key = and(
    eq(t.catalogUsage.householdId, householdId),
    eq(t.catalogUsage.nameNormalized, item.nameNormalized),
  );
  const existing = (await db.select().from(t.catalogUsage).where(key))[0];
  if (existing === undefined) {
    if (icon === null) {
      return;
    }
    // A pick can precede any recorded add (e.g. right after a rename).
    await db.insert(t.catalogUsage).values({
      householdId,
      nameNormalized: item.nameNormalized,
      name: item.name,
      count: 0,
      icon,
      updatedAt: new Date(),
    });
    return;
  }
  await db.update(t.catalogUsage).set({ icon }).where(key);
}

/**
 * Renames a history row (admin cleanup, #111). When the new normalized name
 * already has a row, the two merge: counts add up, the newer row wins the
 * last-used fields, learned category/icon survive from either side and the
 * variant lists combine newest-first.
 */
export async function renameCatalogUsage(
  database: Database,
  householdId: string,
  from: string,
  to: { name: string; nameNormalized: string },
): Promise<CatalogUsage | undefined> {
  const source = await getCatalogUsage(database, householdId, from);
  if (source === undefined) {
    return undefined;
  }
  const { db, t } = unwrap(database);
  const sourceKey = and(
    eq(t.catalogUsage.householdId, householdId),
    eq(t.catalogUsage.nameNormalized, from),
  );
  if (to.nameNormalized === from) {
    await db.update(t.catalogUsage).set({ name: to.name }).where(sourceKey);
    return getCatalogUsage(database, householdId, from);
  }
  const target = await getCatalogUsage(database, householdId, to.nameNormalized);
  if (target === undefined) {
    await db
      .update(t.catalogUsage)
      .set({ name: to.name, nameNormalized: to.nameNormalized })
      .where(sourceKey);
    return getCatalogUsage(database, householdId, to.nameNormalized);
  }
  const newer = source.updatedAt > target.updatedAt ? source : target;
  const older = newer === source ? target : source;
  const variants = [
    ...new Set([...parseVariants(newer.variants), ...parseVariants(older.variants)]),
  ].slice(0, MAX_LEARNED_VARIANTS);
  await db
    .update(t.catalogUsage)
    .set({
      name: to.name,
      count: target.count + source.count,
      categoryId: target.categoryId ?? source.categoryId,
      icon: target.icon ?? source.icon,
      storeId: target.storeId ?? source.storeId,
      lastQuantity: newer.lastQuantity,
      lastUnit: newer.lastUnit,
      lastCount: newer.lastCount,
      lastVariant: newer.lastVariant,
      lastNote: newer.lastNote,
      variants: variants.length === 0 ? null : JSON.stringify(variants),
      updatedAt: newer.updatedAt,
    })
    .where(
      and(
        eq(t.catalogUsage.householdId, householdId),
        eq(t.catalogUsage.nameNormalized, to.nameNormalized),
      ),
    );
  await db.delete(t.catalogUsage).where(sourceKey);
  return getCatalogUsage(database, householdId, to.nameNormalized);
}

/** Admin edit of a history row's learned fields (#111). */
export async function patchCatalogUsage(
  database: Database,
  householdId: string,
  nameNormalized: string,
  patch: {
    categoryId?: string | null | undefined;
    icon?: string | null | undefined;
    storeId?: string | null | undefined;
    clearVariants?: boolean | undefined;
    clearLastUsed?: boolean | undefined;
  },
): Promise<CatalogUsage | undefined> {
  const existing = await getCatalogUsage(database, householdId, nameNormalized);
  if (existing === undefined) {
    return undefined;
  }
  const clearVariants = patch.clearVariants === true;
  const clearLastUsed = patch.clearLastUsed === true;
  const { db, t } = unwrap(database);
  await db
    .update(t.catalogUsage)
    .set({
      categoryId: patch.categoryId === undefined ? existing.categoryId : patch.categoryId,
      icon: patch.icon === undefined ? existing.icon : patch.icon,
      storeId: patch.storeId === undefined ? existing.storeId : patch.storeId,
      variants: clearVariants ? null : existing.variants,
      lastVariant: clearVariants || clearLastUsed ? null : existing.lastVariant,
      lastQuantity: clearLastUsed ? null : existing.lastQuantity,
      lastUnit: clearLastUsed ? null : existing.lastUnit,
      lastCount: clearLastUsed ? null : existing.lastCount,
      lastNote: clearLastUsed ? null : existing.lastNote,
    })
    .where(
      and(
        eq(t.catalogUsage.householdId, householdId),
        eq(t.catalogUsage.nameNormalized, nameNormalized),
      ),
    );
  return getCatalogUsage(database, householdId, nameNormalized);
}

/** Removes a history row (admin cleanup, #111); list entries stay untouched. */
export async function deleteCatalogUsage(
  database: Database,
  householdId: string,
  nameNormalized: string,
): Promise<boolean> {
  const existing = await getCatalogUsage(database, householdId, nameNormalized);
  if (existing === undefined) {
    return false;
  }
  const { db, t } = unwrap(database);
  await db
    .delete(t.catalogUsage)
    .where(
      and(
        eq(t.catalogUsage.householdId, householdId),
        eq(t.catalogUsage.nameNormalized, nameNormalized),
      ),
    );
  return true;
}

/** The household's picked icons by normalized name; they override the matcher. */
export async function getCatalogIcons(
  database: Database,
  householdId: string,
): Promise<Map<string, string>> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ nameNormalized: t.catalogUsage.nameNormalized, icon: t.catalogUsage.icon })
    .from(t.catalogUsage)
    .where(and(eq(t.catalogUsage.householdId, householdId), isNotNull(t.catalogUsage.icon)));
  return new Map(rows.map((row) => [row.nameNormalized, row.icon as string]));
}

/** Marks (or, with null, clears) that the LLM was asked for this item's category. */
export async function setCatalogUsageAsked(
  database: Database,
  householdId: string,
  nameNormalized: string,
  askedAt: Date | null,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db
    .update(t.catalogUsage)
    .set({ categoryAskedAt: askedAt })
    .where(
      and(
        eq(t.catalogUsage.householdId, householdId),
        eq(t.catalogUsage.nameNormalized, nameNormalized),
      ),
    );
}

/** Adopts the guessed category only while no one chose one in the meantime. */
export async function setCatalogUsageCategoryIfUnset(
  database: Database,
  householdId: string,
  nameNormalized: string,
  categoryId: string,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db
    .update(t.catalogUsage)
    .set({ categoryId })
    .where(
      and(
        eq(t.catalogUsage.householdId, householdId),
        eq(t.catalogUsage.nameNormalized, nameNormalized),
        isNull(t.catalogUsage.categoryId),
      ),
    );
}

/** Remembers the category chosen for an item, when a history row exists. */
export async function setCatalogUsageCategory(
  database: Database,
  householdId: string,
  nameNormalized: string,
  categoryId: string | null,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db
    .update(t.catalogUsage)
    .set({ categoryId })
    .where(
      and(
        eq(t.catalogUsage.householdId, householdId),
        eq(t.catalogUsage.nameNormalized, nameNormalized),
      ),
    );
}

/**
 * Remembers the store an item is always bought at (null forgets it). Only
 * explicit "always buy here" choices land here — adds and check-offs never
 * learn a store, so a preference is never guessed behind the user's back.
 */
export async function setCatalogUsageStore(
  database: Database,
  householdId: string,
  nameNormalized: string,
  storeId: string | null,
): Promise<void> {
  const { db, t } = unwrap(database);
  await db
    .update(t.catalogUsage)
    .set({ storeId })
    .where(
      and(
        eq(t.catalogUsage.householdId, householdId),
        eq(t.catalogUsage.nameNormalized, nameNormalized),
      ),
    );
}

function escapeLikePrefix(prefix: string): string {
  // SQLite LIKE has no default ESCAPE character, so wildcards are stripped
  // instead of escaped; item names never contain them anyway.
  return prefix.replace(/[\\%_]/g, '');
}

/** Household history matching the normalized prefix, most-used first. */
export async function searchCatalogUsage(
  database: Database,
  householdId: string,
  normalizedPrefix: string,
  limit: number,
): Promise<CatalogUsage[]> {
  const prefix = escapeLikePrefix(normalizedPrefix);
  if (prefix === '') {
    return [];
  }
  const { db, t } = unwrap(database);
  return db
    .select()
    .from(t.catalogUsage)
    .where(
      and(
        eq(t.catalogUsage.householdId, householdId),
        like(t.catalogUsage.nameNormalized, `${prefix}%`),
      ),
    )
    .orderBy(desc(t.catalogUsage.count), desc(t.catalogUsage.updatedAt))
    .limit(limit);
}

/** Whether the store belongs to a household the list is attached to. */
export async function isStoreLinkedToList(
  database: Database,
  listId: string,
  storeId: string,
): Promise<boolean> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ id: t.stores.id })
    .from(t.stores)
    .innerJoin(
      t.listHouseholds,
      and(
        eq(t.listHouseholds.householdId, t.stores.householdId),
        eq(t.listHouseholds.listId, listId),
      ),
    )
    .where(eq(t.stores.id, storeId));
  return rows.length > 0;
}

/** Whether the category belongs to a household the list is attached to. */
export async function isCategoryLinkedToList(
  database: Database,
  listId: string,
  categoryId: string,
): Promise<boolean> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ id: t.categories.id })
    .from(t.categories)
    .innerJoin(
      t.listHouseholds,
      and(
        eq(t.listHouseholds.householdId, t.categories.householdId),
        eq(t.listHouseholds.listId, listId),
      ),
    )
    .where(eq(t.categories.id, categoryId));
  return rows.length > 0;
}

/** Whether the user belongs to any household the list is attached to. */
export async function isUserInListHousehold(
  database: Database,
  listId: string,
  userId: string,
): Promise<boolean> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ householdId: t.listHouseholds.householdId })
    .from(t.listHouseholds)
    .innerJoin(
      t.householdMembers,
      and(
        eq(t.listHouseholds.householdId, t.householdMembers.householdId),
        eq(t.householdMembers.userId, userId),
      ),
    )
    .where(eq(t.listHouseholds.listId, listId));
  return rows.length > 0;
}

export async function getRemoteInstance(database: Database): Promise<RemoteInstance | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db.select().from(t.remoteInstance).where(eq(t.remoteInstance.id, 1));
  return rows[0];
}

export async function createRemoteInstance(
  database: Database,
  input: { publicKey: string; privateKey: string },
): Promise<RemoteInstance> {
  const { db, t } = unwrap(database);
  const row: RemoteInstance = { id: 1, createdAt: new Date(), ...input };
  await db.insert(t.remoteInstance).values(row);
  return row;
}

export async function createRemoteDevice(
  database: Database,
  input: { name: string; psk: string },
): Promise<RemoteDevice> {
  const { db, t } = unwrap(database);
  const device: RemoteDevice = { id: newId(), createdAt: new Date(), lastSeenAt: null, ...input };
  await db.insert(t.remoteDevices).values(device);
  return device;
}

export async function listRemoteDevices(database: Database): Promise<RemoteDevice[]> {
  const { db, t } = unwrap(database);
  return db.select().from(t.remoteDevices).orderBy(asc(t.remoteDevices.createdAt));
}

export async function getRemoteDevice(
  database: Database,
  id: string,
): Promise<RemoteDevice | undefined> {
  const { db, t } = unwrap(database);
  const rows = await db.select().from(t.remoteDevices).where(eq(t.remoteDevices.id, id));
  return rows[0];
}

export async function deleteRemoteDevice(database: Database, id: string): Promise<boolean> {
  const { db, t } = unwrap(database);
  const rows = await db
    .select({ id: t.remoteDevices.id })
    .from(t.remoteDevices)
    .where(eq(t.remoteDevices.id, id));
  if (rows.length === 0) {
    return false;
  }
  await db.delete(t.remoteDevices).where(eq(t.remoteDevices.id, id));
  return true;
}

export async function touchRemoteDevice(database: Database, id: string, when: Date): Promise<void> {
  const { db, t } = unwrap(database);
  await db.update(t.remoteDevices).set({ lastSeenAt: when }).where(eq(t.remoteDevices.id, id));
}
