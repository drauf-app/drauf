import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHousehold, createStore, getCatalogUsage } from '../src/db/repositories.js';
import type { EntryView } from '../src/lists/items.js';
import { createLocalUser } from '../src/users/service.js';
import { createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'correct-horse-battery';

describe('preferred store per item', () => {
  let ctx: TestApp;
  let christian: { id: string; token: string };
  let listId: string;
  let otherListId: string;
  let householdId: string;
  let rewe: string;
  let kaufland: string;

  function as(user: { token: string }) {
    return { authorization: `Bearer ${user.token}` };
  }

  async function addItem(payload: object, list = listId) {
    return ctx.app.inject({
      method: 'POST',
      url: `/api/lists/${list}/entries`,
      headers: as(christian),
      payload,
    });
  }

  async function patchItem(entryId: string, payload: object) {
    return ctx.app.inject({
      method: 'PATCH',
      url: `/api/lists/${listId}/entries/${entryId}`,
      headers: as(christian),
      payload,
    });
  }

  async function createList(name: string): Promise<string> {
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/lists',
      headers: as(christian),
      payload: { name },
    });
    return (created.json() as { id: string }).id;
  }

  async function createStoreViaApi(name: string): Promise<string> {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/stores',
      headers: as(christian),
      payload: { name },
    });
    expect(response.statusCode).toBe(201);
    return (response.json() as { id: string }).id;
  }

  async function runOps(operations: object[]) {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync/operations',
      headers: as(christian),
      payload: { operations },
    });
    expect(response.statusCode).toBe(200);
    return (response.json() as { results: Array<{ status: string; error?: string }> }).results;
  }

  beforeEach(async () => {
    ctx = await createTestApp();
    const result = await createLocalUser(ctx.database, {
      username: 'christian',
      password: PASSWORD,
      displayName: 'Christian',
      isAdmin: true,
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
    listId = await createList('Weekly shop');
    otherListId = await createList('Party');
    rewe = await createStoreViaApi('Rewe');
    kaufland = await createStoreViaApi('Kaufland');
    const household = await ctx.app.inject({
      method: 'GET',
      url: '/api/households/me',
      headers: as(christian),
    });
    householdId = (household.json() as { id: string }).id;
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('keeps entries store-less by default', async () => {
    const response = await addItem({ name: 'Milch' });
    expect(response.statusCode).toBe(201);
    expect((response.json() as EntryView).storeId).toBeNull();
  });

  it('sets a one-off store without remembering it', async () => {
    const added = (await addItem({ name: 'Veganes Hack', storeId: rewe })).json() as EntryView;
    expect(added.storeId).toBe(rewe);
    // An explicit store on add never trains the preference.
    expect((await getCatalogUsage(ctx.database, householdId, 'veganes hack'))?.storeId).toBeNull();

    const again = (await addItem({ name: 'Veganes Hack' }, otherListId)).json() as EntryView;
    expect(again.storeId).toBeNull();
  });

  it('remembers "always buy here" and stamps it onto later adds', async () => {
    const added = (await addItem({ name: 'Veganes Hack' })).json() as EntryView;
    const patched = await patchItem(added.id, { storeId: rewe, rememberStore: true });
    expect(patched.statusCode).toBe(200);
    expect((patched.json() as EntryView).storeId).toBe(rewe);

    const stamped = (await addItem({ name: 'veganes  hack' }, otherListId)).json() as EntryView;
    expect(stamped.storeId).toBe(rewe);

    // null on add = explicitly any store, overriding the preference.
    const unbound = (
      await addItem({ name: 'Veganes Hack', variant: 'bio', storeId: null }, otherListId)
    ).json() as EntryView;
    expect(unbound.storeId).toBeNull();
  });

  it('keeps a one-off override from changing the preference', async () => {
    const added = (await addItem({ name: 'Veganes Hack' })).json() as EntryView;
    await patchItem(added.id, { storeId: rewe, rememberStore: true });
    await patchItem(added.id, { storeId: kaufland });
    expect((await getCatalogUsage(ctx.database, householdId, 'veganes hack'))?.storeId).toBe(rewe);

    // Clearing with rememberStore forgets the preference.
    await patchItem(added.id, { storeId: '', rememberStore: true });
    expect((await getCatalogUsage(ctx.database, householdId, 'veganes hack'))?.storeId).toBeNull();
  });

  it('adopts a store on merge only when the entry has none', async () => {
    const first = (await addItem({ name: 'Hack', quantity: 200, unit: 'g' })).json() as EntryView;
    const merged = await addItem({ name: 'Hack', quantity: 300, unit: 'g', storeId: rewe });
    expect(merged.statusCode).toBe(200);
    expect((merged.json() as EntryView).storeId).toBe(rewe);

    const kept = await addItem({ name: 'Hack', quantity: 100, unit: 'g', storeId: kaufland });
    expect((kept.json() as EntryView).id).toBe(first.id);
    expect((kept.json() as EntryView).storeId).toBe(rewe);
  });

  it('rejects stores of other households and unknown ids', async () => {
    const foreign = await createHousehold(ctx.database, { name: 'Other', isDefault: false });
    const foreignStore = await createStore(ctx.database, {
      householdId: foreign.id,
      name: 'Foreign',
    });
    for (const storeId of [foreignStore.id, 'does-not-exist']) {
      expect((await addItem({ name: 'Milch', storeId })).statusCode).toBe(400);
    }
    const added = (await addItem({ name: 'Milch' })).json() as EntryView;
    expect((await patchItem(added.id, { storeId: foreignStore.id })).statusCode).toBe(400);

    const results = await runOps([
      {
        id: 'op-foreign-add',
        type: 'entry.add',
        time: new Date().toISOString(),
        data: { listId, name: 'Brot', storeId: foreignStore.id },
      },
      {
        id: 'op-foreign-set',
        type: 'entry.setFields',
        time: new Date().toISOString(),
        data: { listId, entryId: added.id, fields: { storeId: foreignStore.id } },
      },
    ]);
    expect(results.map((result) => result.error)).toEqual(['invalid_store', 'invalid_store']);
  });

  it('applies storeId and rememberStore through sync operations', async () => {
    const added = (await addItem({ name: 'Tofu' })).json() as EntryView;
    const results = await runOps([
      {
        id: 'op-set-store',
        type: 'entry.setFields',
        time: new Date().toISOString(),
        data: { listId, entryId: added.id, fields: { storeId: kaufland, rememberStore: true } },
      },
      {
        id: 'op-add-stamped',
        type: 'entry.add',
        time: new Date().toISOString(),
        data: { listId: otherListId, name: 'Tofu' },
      },
    ]);
    expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
    expect((await getCatalogUsage(ctx.database, householdId, 'tofu'))?.storeId).toBe(kaufland);

    const other = await ctx.app.inject({
      method: 'GET',
      url: `/api/lists/${otherListId}/entries`,
      headers: as(christian),
    });
    expect((other.json() as EntryView[])[0]?.storeId).toBe(kaufland);
  });

  it('returns the preference in suggestions and the catalogue editor', async () => {
    const added = (await addItem({ name: 'Veganes Hack' })).json() as EntryView;
    await patchItem(added.id, { storeId: rewe, rememberStore: true });

    const suggest = await ctx.app.inject({
      method: 'GET',
      url: '/api/catalog/suggest?q=vegan',
      headers: as(christian),
    });
    const [first] = suggest.json() as Array<{ name: string; preferredStoreId?: string | null }>;
    expect(first?.preferredStoreId).toBe(rewe);

    const cleared = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/catalog/items/veganes%20hack',
      headers: as(christian),
      payload: { storeId: null },
    });
    expect(cleared.statusCode).toBe(200);
    expect((cleared.json() as { storeId: string | null }).storeId).toBeNull();

    const invalid = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/catalog/items/veganes%20hack',
      headers: as(christian),
      payload: { storeId: 'does-not-exist' },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it('clears entry and preference when the store is deleted', async () => {
    const added = (await addItem({ name: 'Veganes Hack' })).json() as EntryView;
    await patchItem(added.id, { storeId: rewe, rememberStore: true });
    const deleted = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/stores/${rewe}`,
      headers: as(christian),
    });
    expect(deleted.statusCode).toBe(204);

    const entries = await ctx.app.inject({
      method: 'GET',
      url: `/api/lists/${listId}/entries`,
      headers: as(christian),
    });
    expect((entries.json() as EntryView[])[0]?.storeId).toBeNull();
    expect((await getCatalogUsage(ctx.database, householdId, 'veganes hack'))?.storeId).toBeNull();
  });

  it('records the selected store on check-off', async () => {
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/lists/${listId}`,
      headers: as(christian),
      payload: { defaultStoreId: kaufland },
    });
    const added = (await addItem({ name: 'Milch' })).json() as EntryView;
    await ctx.app.inject({
      method: 'POST',
      url: `/api/lists/${listId}/entries/${added.id}/check`,
      headers: as(christian),
    });
    const exported = (await (
      await ctx.app.inject({
        method: 'GET',
        url: '/api/households/me/export',
        headers: as(christian),
      })
    ).json()) as { purchaseEvents: Array<{ name: string; storeId: string | null }> };
    expect(exported.purchaseEvents.find((row) => row.name === 'Milch')?.storeId).toBe(kaufland);
  });
});
