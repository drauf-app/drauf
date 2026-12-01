/** Server-side PublicUser as it arrives over JSON (dates are ISO strings). */
export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  isAdmin: boolean;
  createdAt: string;
  /** Cached IdP profile picture (#98); null = render initials. */
  avatarUrl: string | null;
  /** OIDC-only accounts have no local password to change. */
  hasPassword: boolean;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface AuthProviders {
  localLogin: boolean;
  oidc: boolean;
}

export interface List {
  id: string;
  name: string;
  icon: string | null;
  color: string | null;
  archived: boolean;
  ownerId: string;
  defaultStoreId: string | null;
  createdAt: string;
  /** Overview extras from GET /api/lists (absent on other list responses). */
  openCount?: number;
  previewIcons?: string[];
}

export interface ListDetail extends List {
  /** What the server actually sends: member references, not full users. */
  members: HouseholdMember[];
}

export interface Category {
  id: string;
  householdId: string;
  /** Stable identifier of seeded base categories; null for household-created ones. */
  key: string | null;
  name: string;
  /** Resolved icon id: the household's override or the base default (#71). */
  icon: string | null;
  sortOrder: number;
  createdAt: string;
}

export interface QuantityGroup {
  unit: string | null;
  quantity: number;
  /** Pack count, only when one counted portion makes up the group (2 × 500 g). */
  count?: number;
}

export interface EntryPortion {
  id: string;
  entryId: string;
  quantity: number | null;
  unit: string | null;
  count: number | null;
  origin: 'manual' | 'recipe';
  /** Which recipe this portion came from (#117); null on manual portions. */
  sourceTitle: string | null;
  /** YYYY-MM-DD the recipe is planned for; null when imported list-only. */
  sourceDate: string | null;
  addedById: string | null;
  createdAt: string;
  updatedAt: string | null;
}

export interface EntryView {
  id: string;
  listId: string;
  name: string;
  nameNormalized: string;
  variant: string | null;
  /** Comma list of fixed shopping flags (Angebot, Dringend, …). */
  flags: string | null;
  note: string | null;
  categoryId: string | null;
  /** Where to buy it; null = any store. */
  storeId: string | null;
  fieldTimes: string | null;
  checkedAt: string | null;
  checkedById: string | null;
  createdAt: string;
  /** Summed per unit; different units stay side by side (no conversion). */
  quantities: QuantityGroup[];
  portions: EntryPortion[];
  /** Catalogue icon for tile views; null when the item is unknown. */
  icon: string | null;
  /** Transient: the server is asking the LLM for a category right now. */
  categorizing?: boolean;
}

/** One quick-add suggestion; history entries come first. */
export interface Suggestion {
  name: string;
  source: 'history' | 'catalog';
  icon: string | null;
  categoryId: string | null;
  sizes: string[];
  varieties: string[];
  /** This household's recently used variants, most recent first. */
  recentVariants?: string[];
  count?: number;
  lastQuantity?: number | null;
  lastUnit?: string | null;
  lastCount?: number | null;
  lastVariant?: string | null;
  lastNote?: string | null;
  /** The store this household always buys the item at; null = any. */
  preferredStoreId?: string | null;
}

export interface StoreWithOrder {
  id: string;
  householdId: string;
  name: string;
  createdAt: string;
  /** Category ids in this store's aisle order; empty = household order. */
  categoryOrder: string[];
  /** Categories this store does not carry (#115); default: carries all. */
  excludedCategoryIds: string[];
}

export interface MealSlot {
  id: string;
  householdId: string;
  name: string;
  sortOrder: number;
  createdAt: string;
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
  /** Present on GET /api/plan/entries responses (#105); null = nobody cooks. */
  cook?: PlanEntryCook | null;
  createdAt: string;
}

/** Embedded cook on GET /api/plan/entries (#105); cookId stays alongside. */
export interface PlanEntryCook {
  id: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface HouseholdMember {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface HouseholdInfo {
  id: string;
  name: string;
  members: HouseholdMember[];
}
