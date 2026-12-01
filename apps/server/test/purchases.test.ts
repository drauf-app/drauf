import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PurchaseStats } from '../src/lists/purchases.js';
import { createLocalUser } from '../src/users/service.js';
import { createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'correct-horse-battery';

describe('purchase statistics (#87)', () => {
  let ctx: TestApp;
  let christian: { id: string; token: string };
  let listId: string;

  function as(user: { token: string }) {
    return { authorization: `Bearer ${user.token}` };
  }

  async function addItem(name: string, payload: object = {}): Promise<string> {
    const response = await ctx.app.inject({
      method: 'POST',
      url: `/api/lists/${listId}/entries`,
      headers: as(christian),
      payload: { name, ...payload },
    });
    expect(response.statusCode).toBe(201);
    return (response.json() as { id: string }).id;
  }

  async function toggle(entryId: string, action: 'check' | 'uncheck'): Promise<void> {
    const response = await ctx.app.inject({
      method: 'POST',
      url: `/api/lists/${listId}/entries/${entryId}/${action}`,
      headers: as(christian),
    });
    expect(response.statusCode).toBe(200);
  }

  async function stats(name: string): Promise<PurchaseStats> {
    const response = await ctx.app.inject({
      method: 'GET',
      url: `/api/catalog/stats?name=${encodeURIComponent(name)}`,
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

  it('records one event per check-off; the undo removes it again', async () => {
    const entry = await addItem('Milch', { quantity: 1, unit: 'l' });
    expect(await stats('Milch')).toEqual({
      timesBought: 0,
      lastBoughtAt: null,
      medianIntervalDays: null,
      preferredStoreId: null,
    });

    await toggle(entry, 'check');
    const once = await stats('Milch');
    expect(once.timesBought).toBe(1);
    expect(once.lastBoughtAt).not.toBeNull();

    // A repeated check is not a second purchase.
    await toggle(entry, 'check');
    expect((await stats('Milch')).timesBought).toBe(1);

    await toggle(entry, 'uncheck');
    expect((await stats('Milch')).timesBought).toBe(0);
    await toggle(entry, 'uncheck');
    expect((await stats('Milch')).timesBought).toBe(0);

    await toggle(entry, 'check');
    expect((await stats('Milch')).timesBought).toBe(1);
  });

  it('keeps events when the entry is deleted, with the quantity snapshot', async () => {
    const entry = await addItem('Hackfleisch', { quantity: 500, unit: 'g' });
    await toggle(entry, 'check');
    const removed = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/lists/${listId}/entries/${entry}`,
      headers: as(christian),
    });
    expect(removed.statusCode).toBe(204);
    expect((await stats('Hackfleisch')).timesBought).toBe(1);

    const exported = (await (
      await ctx.app.inject({
        method: 'GET',
        url: '/api/households/me/export',
        headers: as(christian),
      })
    ).json()) as { purchaseEvents: Array<{ name: string; quantities: string | null }> };
    const event = exported.purchaseEvents.find((row) => row.name === 'Hackfleisch');
    expect(event).toBeDefined();
    expect(JSON.parse(event?.quantities ?? '[]')).toEqual([{ unit: 'g', quantity: 500 }]);
  });

  it('computes last-bought and the median interval from the history', async () => {
    const days = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString();
    // Three purchases of the same item: 10 and 3 days ago, and today —
    // intervals of 7 and 3 days, median 5.
    const schedule = [10, 3, 0];
    for (const [index, offset] of schedule.entries()) {
      const entry = await addItem('Brot');
      const response = await ctx.app.inject({
        method: 'POST',
        url: '/api/sync/operations',
        headers: as(christian),
        payload: {
          operations: [
            {
              id: `check-brot-${index}`,
              type: 'entry.check',
              time: days(offset),
              data: { listId, entryId: entry },
            },
          ],
        },
      });
      const [result] = (response.json() as { results: Array<{ status: string }> }).results;
      expect(result?.status).toBe('applied');
    }

    const result = await stats('Brot');
    expect(result.timesBought).toBe(3);
    expect(result.medianIntervalDays).toBe(5);
    expect(Date.parse(result.lastBoughtAt ?? '')).toBeGreaterThan(Date.now() - 60_000);

    // Replaying an op never doubles an event.
    const replay = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync/operations',
      headers: as(christian),
      payload: {
        operations: [
          {
            id: 'check-brot-0',
            type: 'entry.check',
            time: days(10),
            data: { listId, entryId: 'irrelevant' },
          },
        ],
      },
    });
    expect((replay.json() as { results: Array<{ status: string }> }).results[0]?.status).toBe(
      'duplicate',
    );
    expect((await stats('Brot')).timesBought).toBe(3);
  });

  it('serves stats to catalog:read tokens and refuses unscoped ones', async () => {
    const entry = await addItem('Käse');
    await toggle(entry, 'check');

    for (const [scopes, expected] of [
      [['catalog:read'], 200],
      [['lists:read'], 403],
    ] as const) {
      const minted = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/tokens',
        headers: as(christian),
        payload: { name: `t-${scopes.join()}`, scopes: [...scopes] },
      });
      const { token } = minted.json() as { token: string };
      const response = await ctx.app.inject({
        method: 'GET',
        url: '/api/catalog/stats?name=K%C3%A4se',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.statusCode).toBe(expected);
    }
  });
});
