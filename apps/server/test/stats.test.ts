import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLocalUser } from '../src/users/service.js';
import { createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'correct-horse-battery';
const DAY_MS = 86_400_000;

interface StatsPayload {
  shopping: {
    since: string | null;
    totalPurchases: number;
    topItems: Array<{ name: string; timesBought: number }>;
    topItems30d: Array<{ name: string; timesBought: number }>;
    byCategory: Array<{ name: string | null; count: number }>;
    byWeekday: number[];
  };
  cooking: {
    topRecipes: Array<{ label: string; link: string | null; count: number; lastCookedAt: string }>;
    byCook: Array<{ displayName: string; count: number }>;
    distinctRecipes30d: number;
  };
}

describe('household statistics (#89)', () => {
  let ctx: TestApp;
  let christian: { id: string; token: string };
  let listId: string;

  const isoDay = (offset: number) => new Date(Date.now() - offset * DAY_MS).toISOString();
  const day = (offset: number) => isoDay(offset).slice(0, 10);

  function as(user: { token: string }) {
    return { authorization: `Bearer ${user.token}` };
  }

  async function buyItem(name: string, daysAgo: number, categoryId?: string): Promise<void> {
    const added = await ctx.app.inject({
      method: 'POST',
      url: `/api/lists/${listId}/entries`,
      headers: as(christian),
      payload: { name, ...(categoryId === undefined ? {} : { categoryId }) },
    });
    expect(added.statusCode).toBe(201);
    const entryId = (added.json() as { id: string }).id;
    const checked = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync/operations',
      headers: as(christian),
      payload: {
        operations: [
          {
            id: `buy-${name}-${daysAgo}-${entryId}`,
            type: 'entry.check',
            time: isoDay(daysAgo),
            data: { listId, entryId },
          },
        ],
      },
    });
    expect((checked.json() as { results: Array<{ status: string }> }).results[0]?.status).toBe(
      'applied',
    );
  }

  async function planEntry(payload: object): Promise<void> {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/plan/entries',
      headers: as(christian),
      payload,
    });
    expect(response.statusCode).toBe(201);
  }

  async function getStats(): Promise<StatsPayload> {
    const response = await ctx.app.inject({
      method: 'GET',
      url: '/api/stats',
      headers: as(christian),
    });
    expect(response.statusCode).toBe(200);
    return response.json();
  }

  beforeEach(async () => {
    ctx = await createTestApp({}, { catalog: [] });
    const result = await createLocalUser(ctx.database, {
      username: 'christian',
      password: PASSWORD,
      displayName: 'Christian',
      isAdmin: false,
    });
    if (!result.ok) throw new Error('fixture user not created');
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'christian', password: PASSWORD },
    });
    christian = {
      id: result.user.id,
      token: (login.json() as { accessToken: string }).accessToken,
    };
    const list = await ctx.app.inject({
      method: 'POST',
      url: '/api/lists',
      headers: as(christian),
      payload: { name: 'Weekly shop' },
    });
    listId = (list.json() as { id: string }).id;
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('aggregates purchases: top items, periods, categories, weekday sum', async () => {
    const categories = (await (
      await ctx.app.inject({ method: 'GET', url: '/api/categories', headers: as(christian) })
    ).json()) as Array<{ id: string; key: string | null }>;
    const dairy = categories.find((category) => category.key === 'dairy-chilled')?.id as string;

    await buyItem('Milch', 40, dairy);
    await buyItem('Milch', 10, dairy);
    await buyItem('Milch', 2, dairy);
    await buyItem('Brot', 5);

    const stats = await getStats();
    expect(stats.shopping.totalPurchases).toBe(4);
    expect(stats.shopping.since).not.toBeNull();
    expect(stats.shopping.topItems.map((item) => [item.name, item.timesBought])).toEqual([
      ['Milch', 3],
      ['Brot', 1],
    ]);
    // The 40-days-ago purchase falls out of the 30-day window.
    expect(stats.shopping.topItems30d.map((item) => [item.name, item.timesBought])).toEqual([
      ['Milch', 2],
      ['Brot', 1],
    ]);
    const dairyRow = stats.shopping.byCategory.find((row) => row.name === 'Kühlregal & Molkerei');
    expect(dairyRow?.count).toBe(3);
    expect(stats.shopping.byCategory.find((row) => row.name === null)?.count).toBe(1);
    expect(stats.shopping.byWeekday).toHaveLength(7);
    expect(stats.shopping.byWeekday.reduce((sum, count) => sum + count, 0)).toBe(4);
  });

  it('aggregates cooking from past plan entries only, with cooks and variety', async () => {
    await planEntry({ date: day(10), text: 'Lasagne', cookId: christian.id });
    await planEntry({ date: day(2), text: 'Lasagne ', cookId: christian.id });
    await planEntry({ date: day(1), link: 'https://example.com/r/1', text: 'Curry' });
    // Planned for the future: not cooked yet.
    await planEntry({ date: day(-3), text: 'Raclette' });

    const stats = await getStats();
    expect(stats.cooking.topRecipes.map((recipe) => [recipe.label, recipe.count])).toEqual([
      ['Lasagne', 2],
      ['Curry', 1],
    ]);
    expect(stats.cooking.topRecipes[0]?.lastCookedAt).toBe(day(2));
    expect(stats.cooking.topRecipes[1]?.link).toBe('https://example.com/r/1');
    expect(stats.cooking.byCook).toEqual([
      { userId: christian.id, displayName: 'Christian', count: 2 },
    ]);
    expect(stats.cooking.distinctRecipes30d).toBe(2);
  });

  it('is session-only: 401 anonymous, 403 for API tokens', async () => {
    const anonymous = await ctx.app.inject({ method: 'GET', url: '/api/stats' });
    expect(anonymous.statusCode).toBe(401);

    const minted = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/tokens',
      headers: as(christian),
      payload: { name: 'HA', scopes: ['plan:read', 'catalog:read'] },
    });
    const { token } = minted.json() as { token: string };
    const viaToken = await ctx.app.inject({
      method: 'GET',
      url: '/api/stats',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(viaToken.statusCode).toBe(403);
  });
});
