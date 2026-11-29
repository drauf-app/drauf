import { apiJson } from '../auth/store';

/** Household statistics (#89), server-computed so iOS shows the same numbers. */
export interface HouseholdStats {
  shopping: {
    since: string | null;
    totalPurchases: number;
    topItems: RankedItem[];
    topItems30d: RankedItem[];
    byCategory: Array<{ name: string | null; count: number }>;
    /** Monday-first histogram. */
    byWeekday: number[];
  };
  cooking: {
    topRecipes: Array<{ label: string; link: string | null; count: number; lastCookedAt: string }>;
    byCook: Array<{ userId: string; displayName: string; count: number }>;
    distinctRecipes30d: number;
  };
}

export interface RankedItem {
  name: string;
  nameNormalized: string;
  timesBought: number;
  lastBoughtAt: string;
}

export function fetchStats(): Promise<HouseholdStats> {
  return apiJson<HouseholdStats>('/api/stats');
}
