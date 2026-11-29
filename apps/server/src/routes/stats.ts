import type { CatalogIndex } from '@drauf/catalog';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { AuthGuards, AuthUser } from '../auth/guard.js';
import type { Database } from '../db/index.js';
import {
  listAllPlanEntries,
  listCatalogUsage,
  listCategories,
  listHouseholdMemberUsers,
  listPurchaseEvents,
} from '../db/repositories.js';
import type { PurchaseEvent } from '../db/schema/types.js';
import { getHouseholdForMember } from '../households/service.js';

const DAY_MS = 86_400_000;
const TOP_LIMIT = 10;

interface RankedItem {
  name: string;
  nameNormalized: string;
  timesBought: number;
  lastBoughtAt: string;
}

function rankItems(events: PurchaseEvent[]): RankedItem[] {
  const byItem = new Map<string, { name: string; count: number; last: Date }>();
  for (const event of events) {
    const row = byItem.get(event.nameNormalized);
    if (row === undefined) {
      byItem.set(event.nameNormalized, { name: event.name, count: 1, last: event.boughtAt });
    } else {
      row.count += 1;
      // Events arrive oldest first: the latest spelling and date win.
      row.name = event.name;
      row.last = event.boughtAt;
    }
  }
  return [...byItem.entries()]
    .map(([nameNormalized, row]) => ({
      name: row.name,
      nameNormalized,
      timesBought: row.count,
      lastBoughtAt: row.last.toISOString(),
    }))
    .sort((a, b) => b.timesBought - a.timesBought || b.lastBoughtAt.localeCompare(a.lastBoughtAt))
    .slice(0, TOP_LIMIT);
}

function requireAuthUser(reply: FastifyReply, authUser: AuthUser | undefined): AuthUser {
  if (authUser === undefined) {
    reply.code(401);
    throw new Error('missing auth user');
  }
  return authUser;
}

/**
 * Household statistics (#89): server-computed aggregates over the purchase
 * event log (#87) and the plan history, so web and iOS render the same
 * numbers. Everything stays local to the instance — statistics are for the
 * household, not telemetry.
 */
export function statsRoutes(
  database: Database,
  guards: AuthGuards,
  index: CatalogIndex,
): FastifyPluginAsync {
  return async (app) => {
    app.get('/', { preHandler: guards.authenticate }, async (request, reply) => {
      const auth = requireAuthUser(reply, request.authUser);
      const household = await getHouseholdForMember(database, auth.id);
      if (household === undefined) {
        return reply.code(404).send({ error: 'not_found' });
      }
      const [events, usage, categories, plan, members] = await Promise.all([
        listPurchaseEvents(database, household.id),
        listCatalogUsage(database, household.id),
        listCategories(database, household.id),
        listAllPlanEntries(database, household.id),
        listHouseholdMemberUsers(database, household.id),
      ]);

      // --- Shopping, from the purchase event log (oldest first). ---
      const cutoff30d = Date.now() - 30 * DAY_MS;
      const recent = events.filter((event) => event.boughtAt.getTime() >= cutoff30d);

      // A purchase's category resolves at read time: the household's learned
      // category first, then the base catalogue's default — events carry no
      // category snapshot on purpose, re-categorizing fixes the past too.
      const categoryById = new Map(categories.map((category) => [category.id, category.name]));
      const categoryByKey = new Map(
        categories
          .filter((category) => category.key !== null)
          .map((category) => [category.key as string, category.name]),
      );
      const learned = new Map(usage.map((row) => [row.nameNormalized, row.categoryId]));
      const categoryNameFor = (nameNormalized: string): string | null => {
        const learnedId = learned.get(nameNormalized);
        if (learnedId != null) {
          return categoryById.get(learnedId) ?? null;
        }
        const item = index.byName.get(nameNormalized);
        return item === undefined ? null : (categoryByKey.get(item.categoryKey) ?? null);
      };
      const byCategoryCounts = new Map<string | null, number>();
      for (const event of events) {
        const name = categoryNameFor(event.nameNormalized);
        byCategoryCounts.set(name, (byCategoryCounts.get(name) ?? 0) + 1);
      }
      const byCategory = [...byCategoryCounts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count);

      // Monday-first weekday histogram in the server's local time.
      const byWeekday = [0, 0, 0, 0, 0, 0, 0];
      for (const event of events) {
        const index7 = (event.boughtAt.getDay() + 6) % 7;
        byWeekday[index7] = (byWeekday[index7] ?? 0) + 1;
      }

      // --- Cooking, from the plan history (future entries are plans). ---
      const today = new Date().toISOString().slice(0, 10);
      const cookedCutoff = new Date(cutoff30d).toISOString().slice(0, 10);
      const cooked = plan.filter(
        (entry) => entry.date <= today && (entry.text !== null || entry.link !== null),
      );
      const byRecipe = new Map<
        string,
        { label: string; link: string | null; count: number; lastCookedAt: string }
      >();
      const recent30dKeys = new Set<string>();
      for (const entry of cooked) {
        const key = entry.link ?? `text:${(entry.text ?? '').trim().toLowerCase()}`;
        const label = entry.text?.trim() || (entry.link as string);
        const row = byRecipe.get(key);
        if (row === undefined) {
          byRecipe.set(key, { label, link: entry.link, count: 1, lastCookedAt: entry.date });
        } else {
          row.count += 1;
          row.label = label;
          if (entry.date > row.lastCookedAt) {
            row.lastCookedAt = entry.date;
          }
        }
        if (entry.date >= cookedCutoff) {
          recent30dKeys.add(key);
        }
      }
      const topRecipes = [...byRecipe.values()]
        .sort((a, b) => b.count - a.count || b.lastCookedAt.localeCompare(a.lastCookedAt))
        .slice(0, TOP_LIMIT);

      const memberNames = new Map(members.map((member) => [member.userId, member.displayName]));
      const cookCounts = new Map<string, number>();
      for (const entry of cooked) {
        if (entry.cookId !== null && memberNames.has(entry.cookId)) {
          cookCounts.set(entry.cookId, (cookCounts.get(entry.cookId) ?? 0) + 1);
        }
      }
      const byCook = [...cookCounts.entries()]
        .map(([userId, count]) => ({
          userId,
          displayName: memberNames.get(userId) as string,
          count,
        }))
        .sort((a, b) => b.count - a.count);

      return {
        shopping: {
          since: events[0]?.boughtAt.toISOString() ?? null,
          totalPurchases: events.length,
          topItems: rankItems(events),
          topItems30d: rankItems(recent),
          byCategory,
          byWeekday,
        },
        cooking: {
          topRecipes,
          byCook,
          distinctRecipes30d: recent30dKeys.size,
        },
      };
    });
  };
}
