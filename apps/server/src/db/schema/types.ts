/**
 * Dialect-independent row types. Both the Postgres and the SQLite schema must
 * produce exactly these shapes; the assertions at the bottom fail the build
 * when the schemas drift apart.
 */

export interface User {
  id: string;
  username: string;
  displayName: string;
  /** Null for accounts that sign in via OIDC only. */
  passwordHash: string | null;
  isAdmin: boolean;
  failedLogins: number;
  lockedUntil: Date | null;
  createdAt: Date;
  /** Random filename of the cached IdP profile picture (#98); null = initials. */
  avatarKey: string | null;
}

export interface RefreshToken {
  id: string;
  userId: string;
  tokenHash: string;
  deviceName: string | null;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
}

export interface ApiToken {
  id: string;
  userId: string;
  /** User-chosen label, e.g. the integration the token was made for. */
  name: string;
  tokenHash: string;
  /** JSON array of granted scopes, e.g. ["plan:read"]. */
  scopes: string;
  createdAt: Date;
  /** Coarse on purpose: updated at most once per hour, not per request. */
  lastUsedAt: Date | null;
}

export interface UserIdentity {
  id: string;
  userId: string;
  issuer: string;
  subject: string;
  createdAt: Date;
}

export interface OidcTransaction {
  state: string;
  codeVerifier: string;
  nonce: string;
  clientRedirect: string;
  deviceName: string | null;
  createdAt: Date;
  expiresAt: Date;
}

export interface LoginCode {
  id: string;
  codeHash: string;
  userId: string;
  deviceName: string | null;
  createdAt: Date;
  expiresAt: Date;
}

export interface Household {
  id: string;
  name: string;
  isDefault: boolean;
  /** JSON array of staple names for the import preselection; null = defaults. */
  staples: string | null;
  createdAt: Date;
}

export interface HouseholdMember {
  householdId: string;
  userId: string;
  createdAt: Date;
}

export interface Category {
  id: string;
  householdId: string;
  /** Stable identifier of seeded base categories; null for household-created ones. */
  key: string | null;
  name: string;
  /** Icon id override; null = the base category's default, if any (#71). */
  icon: string | null;
  sortOrder: number;
  createdAt: Date;
}

export interface Store {
  id: string;
  householdId: string;
  name: string;
  createdAt: Date;
}

export interface StoreCategory {
  storeId: string;
  categoryId: string;
  position: number;
}

/** A category a store does not carry (#115). */
export interface StoreExcludedCategory {
  storeId: string;
  categoryId: string;
}

/** One check-off, surviving the entry's deletion (#87). */
export interface PurchaseEvent {
  id: string;
  householdId: string;
  listId: string | null;
  entryId: string;
  nameNormalized: string;
  name: string;
  quantities: string | null;
  checkedById: string | null;
  /** The list's selected store at check-off; null = none selected. */
  storeId: string | null;
  boughtAt: Date;
}

export interface MealSlot {
  id: string;
  householdId: string;
  name: string;
  sortOrder: number;
  createdAt: Date;
}

export interface PlanEntry {
  id: string;
  householdId: string;
  /** ISO calendar date (YYYY-MM-DD). */
  date: string;
  /** Optional meal label (Frühstück, Abendessen, …); days hold 1..n entries. */
  slotId: string | null;
  text: string | null;
  link: string | null;
  imageUrl: string | null;
  cookId: string | null;
  createdAt: Date;
}

export interface AppliedOperation {
  id: string;
  userId: string;
  appliedAt: Date;
}

export interface CatalogUsage {
  householdId: string;
  nameNormalized: string;
  name: string;
  count: number;
  categoryId: string | null;
  lastQuantity: number | null;
  lastUnit: string | null;
  lastVariant: string | null;
  lastCount: number | null;
  lastNote: string | null;
  /** JSON array of recently used variants, most recent first. */
  variants: string | null;
  /** Icon picked by the household; overrides the catalogue matcher. */
  icon: string | null;
  /** Preferred store, set explicitly; stamped onto new entries of this item. */
  storeId: string | null;
  /** When the optional LLM was asked for a category — never ask twice. */
  categoryAskedAt: Date | null;
  updatedAt: Date;
}

export interface InstanceSetting {
  key: string;
  /** JSON-encoded value; the registry knows each key's type. */
  value: string;
  updatedAt: Date;
}

export type PortionOrigin = 'manual' | 'recipe';

export interface ListEntry {
  id: string;
  listId: string;
  name: string;
  nameNormalized: string;
  variant: string | null;
  /** Comma list of fixed shopping flags (badges; not part of the merge key). */
  flags: string | null;
  note: string | null;
  categoryId: string | null;
  /** Where to buy it; null = any store (shown in every store view). */
  storeId: string | null;
  /** JSON object of per-field last-write times (epoch ms) for sync LWW. */
  fieldTimes: string | null;
  checkedAt: Date | null;
  checkedById: string | null;
  createdAt: Date;
}

export interface EntryPortion {
  id: string;
  entryId: string;
  quantity: number | null;
  unit: string | null;
  /** Pack count ("2 × 500 g"); null when none was chosen. */
  count: number | null;
  origin: PortionOrigin;
  /** Which recipe this portion came from (#117) — a snapshot, no FK. */
  sourceTitle: string | null;
  /** YYYY-MM-DD the recipe is planned for; null when imported list-only. */
  sourceDate: string | null;
  addedById: string | null;
  createdAt: Date;
  /** Last portion.set per-portion clock; null = never edited (createdAt rules). */
  updatedAt: Date | null;
}

export interface List {
  id: string;
  name: string;
  icon: string | null;
  color: string | null;
  archived: boolean;
  ownerId: string;
  defaultStoreId: string | null;
  createdAt: Date;
}

export interface ListHousehold {
  listId: string;
  householdId: string;
  createdAt: Date;
}

export interface ListMember {
  listId: string;
  userId: string;
  createdAt: Date;
}

/** Single-row Ed25519 identity for remote access (#142); id is always 1. */
export interface RemoteInstance {
  id: number;
  /** Base64 SPKI DER. */
  publicKey: string;
  /** Base64 PKCS#8 DER. Access to this value equals owning the instance id. */
  privateKey: string;
  createdAt: Date;
}

/** A paired iOS device for remote access (#142). */
export interface RemoteDevice {
  id: string;
  name: string;
  /** Per-device pre-shared key (base64url, 32 bytes). */
  psk: string;
  createdAt: Date;
  /** Updated when a signaling handshake for this device succeeds. */
  lastSeenAt: Date | null;
}

import type * as pg from './pg.js';
import type * as sqlite from './sqlite.js';

type Eq<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;

type _PgUser = Assert<Eq<typeof pg.users.$inferSelect, User>>;
type _PgUserIdentity = Assert<Eq<typeof pg.userIdentities.$inferSelect, UserIdentity>>;
type _PgOidcTransaction = Assert<Eq<typeof pg.oidcTransactions.$inferSelect, OidcTransaction>>;
type _PgLoginCode = Assert<Eq<typeof pg.loginCodes.$inferSelect, LoginCode>>;
type _PgCategory = Assert<Eq<typeof pg.categories.$inferSelect, Category>>;
type _PgStore = Assert<Eq<typeof pg.stores.$inferSelect, Store>>;
type _PgStoreCategory = Assert<Eq<typeof pg.storeCategories.$inferSelect, StoreCategory>>;
type _PgStoreExcludedCategory = Assert<
  Eq<typeof pg.storeExcludedCategories.$inferSelect, StoreExcludedCategory>
>;
type _PgPurchaseEvent = Assert<Eq<typeof pg.purchaseEvents.$inferSelect, PurchaseEvent>>;
type _SqliteCategory = Assert<Eq<typeof sqlite.categories.$inferSelect, Category>>;
type _SqliteStore = Assert<Eq<typeof sqlite.stores.$inferSelect, Store>>;
type _SqliteStoreCategory = Assert<Eq<typeof sqlite.storeCategories.$inferSelect, StoreCategory>>;
type _SqliteStoreExcludedCategory = Assert<
  Eq<typeof sqlite.storeExcludedCategories.$inferSelect, StoreExcludedCategory>
>;
type _SqlitePurchaseEvent = Assert<Eq<typeof sqlite.purchaseEvents.$inferSelect, PurchaseEvent>>;
type _PgAppliedOperation = Assert<Eq<typeof pg.appliedOperations.$inferSelect, AppliedOperation>>;
type _SqliteAppliedOperation = Assert<
  Eq<typeof sqlite.appliedOperations.$inferSelect, AppliedOperation>
>;
type _PgCatalogUsage = Assert<Eq<typeof pg.catalogUsage.$inferSelect, CatalogUsage>>;
type _SqliteCatalogUsage = Assert<Eq<typeof sqlite.catalogUsage.$inferSelect, CatalogUsage>>;
type _PgMealSlot = Assert<Eq<typeof pg.mealSlots.$inferSelect, MealSlot>>;
type _PgPlanEntry = Assert<Eq<typeof pg.planEntries.$inferSelect, PlanEntry>>;
type _SqliteMealSlot = Assert<Eq<typeof sqlite.mealSlots.$inferSelect, MealSlot>>;
type _SqlitePlanEntry = Assert<Eq<typeof sqlite.planEntries.$inferSelect, PlanEntry>>;
type _PgListEntry = Assert<Eq<typeof pg.listEntries.$inferSelect, ListEntry>>;
type _PgEntryPortion = Assert<Eq<typeof pg.entryPortions.$inferSelect, EntryPortion>>;
type _SqliteListEntry = Assert<Eq<typeof sqlite.listEntries.$inferSelect, ListEntry>>;
type _SqliteEntryPortion = Assert<Eq<typeof sqlite.entryPortions.$inferSelect, EntryPortion>>;
type _PgList = Assert<Eq<typeof pg.lists.$inferSelect, List>>;
type _PgListHousehold = Assert<Eq<typeof pg.listHouseholds.$inferSelect, ListHousehold>>;
type _PgListMember = Assert<Eq<typeof pg.listMembers.$inferSelect, ListMember>>;
type _SqliteList = Assert<Eq<typeof sqlite.lists.$inferSelect, List>>;
type _SqliteListHousehold = Assert<Eq<typeof sqlite.listHouseholds.$inferSelect, ListHousehold>>;
type _SqliteListMember = Assert<Eq<typeof sqlite.listMembers.$inferSelect, ListMember>>;
type _SqliteUserIdentity = Assert<Eq<typeof sqlite.userIdentities.$inferSelect, UserIdentity>>;
type _SqliteOidcTransaction = Assert<
  Eq<typeof sqlite.oidcTransactions.$inferSelect, OidcTransaction>
>;
type _SqliteLoginCode = Assert<Eq<typeof sqlite.loginCodes.$inferSelect, LoginCode>>;
type _PgApiToken = Assert<Eq<typeof pg.apiTokens.$inferSelect, ApiToken>>;
type _SqliteApiToken = Assert<Eq<typeof sqlite.apiTokens.$inferSelect, ApiToken>>;
type _PgRefreshToken = Assert<Eq<typeof pg.refreshTokens.$inferSelect, RefreshToken>>;
type _PgHousehold = Assert<Eq<typeof pg.households.$inferSelect, Household>>;
type _PgInstanceSetting = Assert<Eq<typeof pg.instanceSettings.$inferSelect, InstanceSetting>>;
type _PgHouseholdMember = Assert<Eq<typeof pg.householdMembers.$inferSelect, HouseholdMember>>;
type _SqliteUser = Assert<Eq<typeof sqlite.users.$inferSelect, User>>;
type _SqliteRefreshToken = Assert<Eq<typeof sqlite.refreshTokens.$inferSelect, RefreshToken>>;
type _SqliteHousehold = Assert<Eq<typeof sqlite.households.$inferSelect, Household>>;
type _SqliteInstanceSetting = Assert<
  Eq<typeof sqlite.instanceSettings.$inferSelect, InstanceSetting>
>;
type _SqliteHouseholdMember = Assert<
  Eq<typeof sqlite.householdMembers.$inferSelect, HouseholdMember>
>;
type _PgRemoteInstance = Assert<Eq<typeof pg.remoteInstance.$inferSelect, RemoteInstance>>;
type _SqliteRemoteInstance = Assert<Eq<typeof sqlite.remoteInstance.$inferSelect, RemoteInstance>>;
type _PgRemoteDevice = Assert<Eq<typeof pg.remoteDevices.$inferSelect, RemoteDevice>>;
type _SqliteRemoteDevice = Assert<Eq<typeof sqlite.remoteDevices.$inferSelect, RemoteDevice>>;
