import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// No database-side defaults: values are set in code so that insert behaviour
// stays identical across dialects (see schema/types.ts).

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  // Null for accounts that sign in via OIDC only.
  passwordHash: text('password_hash'),
  isAdmin: boolean('is_admin').notNull(),
  failedLogins: integer('failed_logins').notNull(),
  lockedUntil: timestamp('locked_until', { withTimezone: true, mode: 'date' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  /**
   * Random filename of the cached IdP profile picture (#98), e.g. "x…y.webp".
   * Rotated whenever the image changes, so avatar URLs are unguessable and
   * cache-bust themselves. Null = no avatar, render initials.
   */
  avatarKey: text('avatar_key').unique(),
});

export const refreshTokens = pgTable('refresh_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  // Only a hash of the token is stored; the token itself exists client-side only.
  tokenHash: text('token_hash').notNull().unique(),
  deviceName: text('device_name'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true, mode: 'date' }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
});

export const apiTokens = pgTable('api_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** User-chosen label, e.g. the integration the token was made for. */
  name: text('name').notNull(),
  // Only the SHA-256 hash is stored; the token is shown once at creation.
  tokenHash: text('token_hash').notNull().unique(),
  /** JSON array of granted scopes, e.g. ["plan:read"]. */
  scopes: text('scopes').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  /** Coarse on purpose: updated at most once per hour, not per request. */
  lastUsedAt: timestamp('last_used_at', { withTimezone: true, mode: 'date' }),
});

export const households = pgTable(
  'households',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    isDefault: boolean('is_default').notNull(),
    /** JSON array of staple names for the import preselection; null = defaults. */
    staples: text('staples'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [uniqueIndex('households_one_default_idx').on(t.isDefault).where(sql`${t.isDefault}`)],
);

export const householdMembers = pgTable(
  'household_members',
  {
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.userId] })],
);

/** Links an OIDC identity (issuer + subject) to a local user account. */
export const userIdentities = pgTable(
  'user_identities',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [uniqueIndex('user_identities_issuer_subject_idx').on(t.issuer, t.subject)],
);

/** Pending OIDC authorization round-trips, keyed by the state parameter. */
export const oidcTransactions = pgTable('oidc_transactions', {
  state: text('state').primaryKey(),
  codeVerifier: text('code_verifier').notNull(),
  nonce: text('nonce').notNull(),
  clientRedirect: text('client_redirect').notNull(),
  deviceName: text('device_name'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
});

export const lists = pgTable('lists', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  icon: text('icon'),
  color: text('color'),
  archived: boolean('archived').notNull(),
  // No cascade: deleting a user must never silently delete a shared list.
  ownerId: text('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  /** The store preselected while shopping (L7); switching re-sorts the list. */
  defaultStoreId: text('default_store_id').references(() => stores.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
});

/** Lists belong to households n:m; in the MVP always the default household. */
export const listHouseholds = pgTable(
  'list_households',
  {
    listId: text('list_id')
      .notNull()
      .references(() => lists.id, { onDelete: 'cascade' }),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.listId, t.householdId] })],
);

export const listMembers = pgTable(
  'list_members',
  {
    listId: text('list_id')
      .notNull()
      .references(() => lists.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.listId, t.userId] })],
);

/**
 * Shopping categories per household. The seeded base set carries a stable
 * `key` (referenced by the item catalogue later) and cannot be deleted;
 * household-created categories have no key.
 */
export const categories = pgTable(
  'categories',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    key: text('key'),
    name: text('name').notNull(),
    /** Icon id override; base categories fall back to their default (#71). */
    icon: text('icon'),
    sortOrder: integer('sort_order').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('categories_household_key_idx')
      .on(t.householdId, t.key)
      .where(sql`${t.key} IS NOT NULL`),
  ],
);

/** Stores are first-class household objects, each with its own category order. */
export const stores = pgTable('stores', {
  id: text('id').primaryKey(),
  householdId: text('household_id')
    .notNull()
    .references(() => households.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
});

/** Per-store category order (drag & drop); categories not listed follow the default order. */
export const storeCategories = pgTable(
  'store_categories',
  {
    storeId: text('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.categoryId] })],
);

/**
 * Categories a store does NOT carry (#115). An exclusion list on purpose:
 * a newly created category defaults to "carried everywhere" instead of
 * silently vanishing from every store.
 */
export const storeExcludedCategories = pgTable(
  'store_excluded_categories',
  {
    storeId: text('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.categoryId] })],
);

/** Meal slots of a household's weekly plan (W2), e.g. lunch and dinner. */
export const mealSlots = pgTable('meal_slots', {
  id: text('id').primaryKey(),
  householdId: text('household_id')
    .notNull()
    .references(() => households.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
});

/** Plan entries: free text or a recipe link, plus who cooks; 1..n per day. */
export const planEntries = pgTable(
  'plan_entries',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    /** ISO calendar date (YYYY-MM-DD); text keeps it identical across dialects. */
    date: text('date').notNull(),
    /** Optional meal label (Frühstück, Abendessen, …); days hold 1..n entries. */
    slotId: text('slot_id').references(() => mealSlots.id, { onDelete: 'set null' }),
    text: text('text'),
    link: text('link'),
    /** Preview image of the linked recipe (W4); always shown via the proxy. */
    imageUrl: text('image_url'),
    cookId: text('cook_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [index('plan_entries_day_idx').on(t.householdId, t.date)],
);

/**
 * Household shopping history per item name (K3 + K4): learning store for
 * suggestions and, for items unknown to the base catalogue, the household
 * catalogue itself (the row carries the learned category).
 */
export const catalogUsage = pgTable(
  'catalog_usage',
  {
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    nameNormalized: text('name_normalized').notNull(),
    /** Last-used display spelling. */
    name: text('name').notNull(),
    count: integer('count').notNull(),
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
    lastQuantity: doublePrecision('last_quantity'),
    lastUnit: text('last_unit'),
    lastVariant: text('last_variant'),
    lastCount: integer('last_count'),
    lastNote: text('last_note'),
    /** JSON array of recently used variants, most recent first (K2 custom chips). */
    variants: text('variants'),
    /** Icon picked by the household; overrides the catalogue matcher. */
    icon: text('icon'),
    /** Preferred store, set explicitly ("always buy here"); stamped onto new entries. */
    storeId: text('store_id').references(() => stores.id, { onDelete: 'set null' }),
    /** When the optional LLM was asked for a category — never ask twice. */
    categoryAskedAt: timestamp('category_asked_at', { withTimezone: true, mode: 'date' }),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.nameNormalized] })],
);

/**
 * One purchase: written when an entry is checked off, removed again by the
 * undo (#87). entryId has no FK on purpose — the event must survive the
 * entry's later deletion; the list reference is kept but nulled when the
 * list goes.
 */
export const purchaseEvents = pgTable(
  'purchase_events',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    listId: text('list_id').references(() => lists.id, { onDelete: 'set null' }),
    entryId: text('entry_id').notNull(),
    nameNormalized: text('name_normalized').notNull(),
    name: text('name').notNull(),
    /** JSON snapshot of the merged quantity groups at check-off. */
    quantities: text('quantities'),
    checkedById: text('checked_by_id').references(() => users.id, { onDelete: 'set null' }),
    /** The list's selected store at check-off; a snapshot, no FK (like entryId). */
    storeId: text('store_id'),
    boughtAt: timestamp('bought_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [
    index('purchase_events_household_name_idx').on(t.householdId, t.nameNormalized),
    index('purchase_events_household_time_idx').on(t.householdId, t.boughtAt),
  ],
);

/** One row per distinct item on a list; quantities live in entryPortions. */
export const listEntries = pgTable(
  'list_entries',
  {
    id: text('id').primaryKey(),
    listId: text('list_id')
      .notNull()
      .references(() => lists.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Merge key (with variant): lowercased, whitespace-collapsed name. */
    nameNormalized: text('name_normalized').notNull(),
    variant: text('variant'),
    /** Comma list of fixed shopping flags (Angebot, Dringend, …). */
    flags: text('flags'),
    note: text('note'),
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
    /** Where to buy it; null = any store. Stamped from the item's preference on add. */
    storeId: text('store_id').references(() => stores.id, { onDelete: 'set null' }),
    /** JSON object of per-field last-write times (epoch ms) for sync LWW. */
    fieldTimes: text('field_times'),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }),
    checkedById: text('checked_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [index('list_entries_list_name_idx').on(t.listId, t.nameNormalized)],
);

/** One partial quantity of an entry, with its origin kept traceable (L4). */
export const entryPortions = pgTable('entry_portions', {
  id: text('id').primaryKey(),
  entryId: text('entry_id')
    .notNull()
    .references(() => listEntries.id, { onDelete: 'cascade' }),
  quantity: doublePrecision('quantity'),
  unit: text('unit'),
  /** Pack count: 2 × 500 g keeps both numbers visible while shopping. */
  count: integer('count'),
  origin: text('origin', { enum: ['manual', 'recipe'] }).notNull(),
  /** Which recipe this portion came from (#117) — a snapshot, no FK. */
  sourceTitle: text('source_title'),
  /** YYYY-MM-DD the recipe is planned for; null when imported list-only. */
  sourceDate: text('source_date'),
  addedById: text('added_by_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  /** Last portion.set per-portion clock; null = never edited (createdAt rules). */
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }),
});

/** Processed sync operation ids: replaying a queued operation is a no-op. */
/** Instance-wide runtime settings (#73); env-pinned keys never get rows. */
export const instanceSettings = pgTable('instance_settings', {
  key: text('key').primaryKey(),
  /** JSON-encoded value; the registry knows each key's type. */
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull(),
});

export const appliedOperations = pgTable('applied_operations', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  appliedAt: timestamp('applied_at', { withTimezone: true, mode: 'date' }).notNull(),
});

/** One-time codes handed to the client after the OIDC callback; stored hashed. */
export const loginCodes = pgTable('login_codes', {
  id: text('id').primaryKey(),
  codeHash: text('code_hash').notNull().unique(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  deviceName: text('device_name'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
});

/**
 * Single-row Ed25519 identity for remote access (#142). The instance id the
 * signaling relay knows is derived from the public key, so the row must
 * survive restarts; it is created lazily on first remote use.
 */
export const remoteInstance = pgTable('remote_instance', {
  /** Always 1; the table holds exactly one row. */
  id: integer('id').primaryKey(),
  /** Base64 SPKI DER. */
  publicKey: text('public_key').notNull(),
  /** Base64 PKCS#8 DER. Access to this value equals owning the instance id. */
  privateKey: text('private_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
});

/** A paired iOS device for remote access (#142). */
export const remoteDevices = pgTable('remote_devices', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Per-device pre-shared key (base64url, 32 bytes): revoking one device never rotates another. */
  psk: text('psk').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  /** Updated when a signaling handshake for this device succeeds. */
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true, mode: 'date' }),
});
