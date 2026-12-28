import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Category, EntryView, ListDetail, StoreWithOrder, Suggestion } from '../src/api/types';
import { loginLocal, resetAuthForTests } from '../src/auth/store';
import { STORE_HINT_MS } from '../src/components/QuickAdd';
import { pendingOps } from '../src/lib/offline';
import { ListPage } from '../src/pages/ListPage';
import { fakeResponse, type RecordedRequest, stubFetch } from './fake-fetch';

const LIST: ListDetail = {
  id: 'l1',
  name: 'Wocheneinkauf',
  icon: null,
  color: null,
  archived: false,
  ownerId: 'u1',
  defaultStoreId: null,
  createdAt: '2026-11-12T00:00:00.000Z',
  members: [],
};

const CATEGORIES: Category[] = [
  {
    id: 'c1',
    householdId: 'h1',
    key: 'fruit-vegetables',
    name: 'Obst & Gemüse',
    icon: '🥕',
    sortOrder: 0,
    createdAt: '2026-11-12T00:00:00.000Z',
  },
  {
    id: 'c6',
    householdId: 'h1',
    key: 'pasta-rice-canned',
    name: 'Nudeln, Reis & Konserven',
    icon: '🍝',
    sortOrder: 5,
    createdAt: '2026-11-12T00:00:00.000Z',
  },
];

function entryView(overrides: Partial<EntryView>): EntryView {
  return {
    id: 'e1',
    listId: 'l1',
    name: 'Milch',
    nameNormalized: 'milch',
    variant: null,
    flags: null,
    note: null,
    categoryId: 'c1',
    storeId: null,
    fieldTimes: null,
    checkedAt: null,
    checkedById: null,
    createdAt: '2026-11-12T00:00:00.000Z',
    quantities: [],
    portions: [],
    icon: null,
    ...overrides,
  };
}

const SUGGESTION: Suggestion = {
  name: 'Nudeln',
  source: 'history',
  icon: '🍝',
  categoryId: 'c6',
  sizes: ['500 g'],
  varieties: ['Spaghetti'],
  lastQuantity: 500,
  lastUnit: 'g',
  lastVariant: null,
  lastNote: 'al dente',
};

interface StubOptions {
  list?: ListDetail;
  stores?: StoreWithOrder[];
  entries?: EntryView[];
  suggestions?: Suggestion[];
  onEntryPost?: (body: string) => EntryView;
  onEntryPatch?: (url: string, body: string) => EntryView;
  onCheck?: (url: string) => EntryView;
  onListPatch?: (body: string) => ListDetail;
}

function stubListApi(options: StubOptions = {}): RecordedRequest[] {
  return stubFetch((url, init) => {
    const method = init?.method ?? 'GET';
    if (url === '/api/lists/l1' && method === 'GET') {
      return fakeResponse(200, options.list ?? LIST);
    }
    if (url === '/api/lists/l1' && method === 'PATCH') {
      const view = options.onListPatch?.(String(init?.body));
      return view === undefined ? undefined : fakeResponse(200, view);
    }
    if (url === '/api/lists/l1/entries' && method === 'GET') {
      return fakeResponse(200, options.entries ?? [entryView({})]);
    }
    if (url === '/api/categories' && method === 'GET') {
      return fakeResponse(200, CATEGORIES);
    }
    if (url === '/api/stores' && method === 'GET') {
      return fakeResponse(200, options.stores ?? []);
    }
    if (url.startsWith('/api/catalog/suggest?') && method === 'GET') {
      return fakeResponse(200, options.suggestions ?? [SUGGESTION]);
    }
    // Mutations without a configured handler fail like a network error.
    if (url === '/api/lists/l1/entries' && method === 'POST') {
      const view = options.onEntryPost?.(String(init?.body));
      return view === undefined ? undefined : fakeResponse(201, view);
    }
    if (url.endsWith('/check') && method === 'POST') {
      const view = options.onCheck?.(url);
      return view === undefined ? undefined : fakeResponse(200, view);
    }
    if (url.startsWith('/api/lists/l1/entries/') && method === 'PATCH') {
      const view = options.onEntryPatch?.(url, String(init?.body));
      return view === undefined ? undefined : fakeResponse(200, view);
    }
    return undefined;
  });
}

function renderListPage() {
  return render(
    <MemoryRouter initialEntries={['/lists/l1']}>
      <Routes>
        <Route path="/lists/:id" element={<ListPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ListPage', () => {
  it('renders entries grouped under their category', async () => {
    stubListApi();
    renderListPage();

    expect(await screen.findByText('Milch')).toBeDefined();
    expect(screen.getByText('Obst & Gemüse')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Wocheneinkauf' })).toBeDefined();
    // No stores in the household: no store switcher at all.
    expect(screen.queryByRole('button', { name: /^Laden:/ })).toBeNull();
  });

  it('shows the category icon in the group header (#71)', async () => {
    stubListApi();
    renderListPage();

    await screen.findByText('Milch');
    const header = screen.getByText('Obst & Gemüse').closest('h2') as HTMLElement;
    const icon = header.querySelector('.openmoji') as HTMLElement;
    expect(icon).not.toBeNull();
    expect(icon.style.getPropertyValue('--openmoji-url')).toBe('url(/openmoji/1F955.svg)');
  });

  it('moves entries bound to another store into their own block, chip included', async () => {
    const store = (id: string, name: string): StoreWithOrder => ({
      id,
      householdId: 'h1',
      name,
      createdAt: '',
      categoryOrder: [],
      excludedCategoryIds: [],
    });
    stubListApi({
      list: { ...LIST, defaultStoreId: 'rewe' },
      stores: [store('rewe', 'Rewe'), store('kaufland', 'Kaufland')],
      entries: [
        entryView({ id: 'e1', name: 'Milch' }),
        entryView({
          id: 'e2',
          name: 'Veganes Hack',
          nameNormalized: 'veganes hack',
          storeId: 'rewe',
        }),
        entryView({ id: 'e3', name: 'Tofu', nameNormalized: 'tofu', storeId: 'kaufland' }),
      ],
    });
    renderListPage();

    await screen.findByText('Milch');
    expect(screen.getByRole('button', { name: 'Laden: Rewe' })).toBeDefined();
    const block = screen.getByText('Für andere Läden').closest('section') as HTMLElement;
    expect(within(block).getByText('Tofu')).toBeDefined();
    expect(within(block).getByText('Kaufland')).toBeDefined();
    expect(within(block).queryByText('Milch')).toBeNull();
    // Bound to the selected store is the expected case: no chip.
    const hack = screen.getByText('Veganes Hack').closest('li') as HTMLElement;
    expect(within(hack).queryByText('Rewe')).toBeNull();
    expect(block.contains(hack)).toBe(false);
  });

  it('adds a tapped suggestion bare and adjusts it via drawer chips', async () => {
    const posted: string[] = [];
    const patched: string[] = [];
    let current = entryView({
      id: 'e2',
      name: 'Nudeln',
      nameNormalized: 'nudeln',
      categoryId: 'c6',
    });
    stubListApi({
      onEntryPost: (body) => {
        posted.push(body);
        return current;
      },
      onEntryPatch: (_url, body) => {
        patched.push(body);
        const fields = JSON.parse(body) as { quantity?: number; unit?: string; count?: number };
        current = {
          ...current,
          quantities:
            fields.quantity === undefined && fields.count === undefined
              ? []
              : [
                  {
                    unit: fields.unit === '' || fields.unit === undefined ? null : fields.unit,
                    quantity: fields.quantity ?? fields.count ?? 0,
                    ...(fields.quantity !== undefined && fields.count !== undefined
                      ? { count: fields.count }
                      : {}),
                  },
                ],
        };
        return current;
      },
    });
    renderListPage();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Was brauchst du?'), 'nud');
    await user.click(await screen.findByRole('option', { name: /Nudeln/ }));

    // Added immediately and bare: no amount, no variety.
    expect(posted).toHaveLength(1);
    expect(JSON.parse(posted[0] ?? '{}')).toEqual({ name: 'Nudeln', categoryId: 'c6' });

    // The drawer shows the details view with the last-used size highlighted.
    expect(await screen.findByLabelText('Nächster Artikel …')).toBeDefined();
    const sizeChip = await screen.findByRole('button', { name: '500 g' });
    expect(sizeChip.hasAttribute('data-highlighted')).toBe(true);

    await user.click(sizeChip);
    expect(JSON.parse(patched[0] ?? '{}')).toEqual({ quantity: 500, unit: 'g' });

    // A count composes with the size instead of replacing it (2 × 500 g).
    const activeChip = await screen.findByRole('button', { name: '500 g' });
    expect(activeChip.getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: '2' }));
    expect(JSON.parse(patched[1] ?? '{}')).toEqual({ count: 2, quantity: 500, unit: 'g' });

    // Tapping the active size keeps the count; tapping the count clears it.
    await user.click(await screen.findByRole('button', { name: '500 g' }));
    expect(JSON.parse(patched[2] ?? '{}')).toEqual({ count: 2 });

    // Typing the next article returns to suggestions.
    await user.type(screen.getByLabelText('Nächster Artikel …'), 'mi');
    expect(await screen.findByRole('option', { name: /Nudeln/ })).toBeDefined();
  });

  describe('store chips in the drawer', () => {
    const STORES: StoreWithOrder[] = ['Rewe', 'Kaufland'].map((name) => ({
      id: name.toLowerCase(),
      householdId: 'h1',
      name,
      createdAt: '',
      categoryOrder: [],
      excludedCategoryIds: [],
    }));

    function stubWithStores(suggestion: Suggestion, added: EntryView) {
      const patched: unknown[] = [];
      let current = added;
      stubListApi({
        stores: STORES,
        entries: [],
        suggestions: [suggestion],
        onEntryPost: () => current,
        onEntryPatch: (_url, body) => {
          const fields = JSON.parse(body) as { storeId?: string };
          patched.push(JSON.parse(body));
          if (fields.storeId !== undefined) {
            current = { ...current, storeId: fields.storeId === '' ? null : fields.storeId };
          }
          return current;
        },
      });
      return patched;
    }

    async function addVeganesHack() {
      renderListPage();
      const user = userEvent.setup();
      await user.type(await screen.findByLabelText('Was brauchst du?'), 'veg');
      await user.click(await screen.findByRole('option', { name: /Veganes Hack/ }));
      return user;
    }

    const HACK = entryView({ id: 'e2', name: 'Veganes Hack', nameNormalized: 'veganes hack' });

    it('remembers the store for an item that had none, corrections included', async () => {
      const patched = stubWithStores(
        { ...SUGGESTION, name: 'Veganes Hack', preferredStoreId: null },
        HACK,
      );
      const user = await addVeganesHack();

      await user.click(await screen.findByRole('button', { name: 'Rewe' }));
      expect(await screen.findByText('Für dieses Produkt gemerkt')).toBeDefined();
      // Correcting a mis-tap re-learns instead of leaving the wrong store behind.
      await user.click(screen.getByRole('button', { name: 'Kaufland' }));
      expect(
        (await screen.findByRole('button', { name: 'Kaufland' })).getAttribute('aria-pressed'),
      ).toBe('true');
      // Tapping the active chip clears it again.
      await user.click(screen.getByRole('button', { name: 'Kaufland' }));
      expect(patched).toEqual([
        { storeId: 'rewe', rememberStore: true },
        { storeId: 'kaufland', rememberStore: true },
        { storeId: '', rememberStore: true },
      ]);
    });

    it('treats a different store as a one-off when the item has one', async () => {
      const patched = stubWithStores(
        { ...SUGGESTION, name: 'Veganes Hack', preferredStoreId: 'rewe' },
        { ...HACK, storeId: 'rewe' },
      );
      const user = await addVeganesHack();

      // The stamped store shows as active right away.
      expect(
        (await screen.findByRole('button', { name: 'Rewe' })).getAttribute('aria-pressed'),
      ).toBe('true');
      await user.click(screen.getByRole('button', { name: 'Kaufland' }));
      expect(await screen.findByText(/Nur dieses Mal/)).toBeDefined();
      expect(patched).toEqual([{ storeId: 'kaufland' }]);
    });

    it('turns a one-off into the remembered store via the Merken pill', async () => {
      const patched = stubWithStores(
        { ...SUGGESTION, name: 'Veganes Hack', preferredStoreId: 'rewe' },
        { ...HACK, storeId: 'rewe' },
      );
      const user = await addVeganesHack();

      await user.click(await screen.findByRole('button', { name: 'Kaufland' }));
      await user.click(await screen.findByRole('button', { name: 'Merken' }));
      expect(await screen.findByText('Für dieses Produkt gemerkt')).toBeDefined();
      expect(screen.queryByRole('button', { name: 'Merken' })).toBeNull();

      // Clearing and then Merken forgets the preference ('' = any store).
      await user.click(screen.getByRole('button', { name: 'Kaufland' }));
      await user.click(await screen.findByRole('button', { name: 'Merken' }));
      // The store travels with Merken, so an in-flight chip patch cannot win.
      expect(patched).toEqual([
        { storeId: 'kaufland' },
        { storeId: 'kaufland', rememberStore: true },
        { storeId: '' },
        { storeId: '', rememberStore: true },
      ]);
    });

    it('withdraws the Merken offer after a few seconds', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        stubWithStores(
          { ...SUGGESTION, name: 'Veganes Hack', preferredStoreId: 'rewe' },
          { ...HACK, storeId: 'rewe' },
        );
        renderListPage();
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        await user.type(await screen.findByLabelText('Was brauchst du?'), 'veg');
        await user.click(await screen.findByRole('option', { name: /Veganes Hack/ }));
        await user.click(await screen.findByRole('button', { name: 'Kaufland' }));
        expect(await screen.findByRole('button', { name: 'Merken' })).toBeDefined();

        await act(async () => {
          vi.advanceTimersByTime(STORE_HINT_MS);
        });
        expect(screen.queryByRole('button', { name: 'Merken' })).toBeNull();
      } finally {
        // Let timeouts queued meanwhile (Base UI's included) run first:
        // dropping them leaves state behind that breaks later tests' menu
        // clicks (seen with jsdom 31).
        await act(async () => {
          vi.runOnlyPendingTimers();
        });
        vi.useRealTimers();
      }
    });
  });

  it('shows the categorizing hint only while the guess is pending', async () => {
    stubListApi({
      entries: [
        entryView({ categoryId: null, categorizing: true }),
        entryView({ id: 'e9', name: 'Brot', nameNormalized: 'brot', categoryId: null }),
      ],
    });
    renderListPage();

    await screen.findByText('Milch');
    // Hint for the pending entry only; the resolved one shows nothing.
    expect(screen.getAllByText('Kategorie wird geraten …')).toHaveLength(1);
  });

  it('adds a suggestion picked with arrow keys and Enter', async () => {
    const posted: string[] = [];
    stubListApi({
      suggestions: [SUGGESTION, { ...SUGGESTION, name: 'Nudelsalat', source: 'catalog' }],
      onEntryPost: (body) => {
        posted.push(body);
        return entryView({ id: 'e2', name: 'Nudeln', nameNormalized: 'nudeln', categoryId: 'c6' });
      },
    });
    renderListPage();
    const user = userEvent.setup();

    const input = await screen.findByLabelText('Was brauchst du?');
    await user.type(input, 'nud');
    await screen.findByRole('option', { name: 'Nudelsalat' });

    // Down wraps through the tiles, Up steps back; the input announces the
    // highlight via aria-activedescendant while focus stays in the field.
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getByRole('option', { name: 'Nudelsalat' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('option', { name: 'Nudeln' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(input.getAttribute('aria-activedescendant')).toBe('quick-add-option-0');

    await user.keyboard('{Enter}');
    expect(posted).toHaveLength(1);
    // The highlighted suggestion is added, not the typed free text.
    expect(JSON.parse(posted[0] ?? '{}')).toEqual({ name: 'Nudeln', categoryId: 'c6' });
    expect(await screen.findByLabelText('Nächster Artikel …')).toBeDefined();
  });

  it('keeps Enter as free-text add while nothing is highlighted', async () => {
    const posted: string[] = [];
    stubListApi({
      onEntryPost: (body) => {
        posted.push(body);
        return entryView({ id: 'e3', name: 'Nudelholz', nameNormalized: 'nudelholz' });
      },
    });
    renderListPage();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Was brauchst du?'), 'Nudelholz');
    await screen.findByRole('option', { name: 'Nudeln' });
    await user.keyboard('{Enter}');

    expect(posted).toHaveLength(1);
    expect(JSON.parse(posted[0] ?? '{}')).toEqual({ name: 'Nudelholz' });
  });

  it('clears the highlight on the first Escape and closes the drawer on the second', async () => {
    stubListApi();
    renderListPage();
    const user = userEvent.setup();

    const input = await screen.findByLabelText('Was brauchst du?');
    await user.type(input, 'nud');
    await screen.findByRole('option', { name: 'Nudeln' });
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: 'Nudeln' }).getAttribute('aria-selected')).toBe(
      'true',
    );

    await user.keyboard('{Escape}');
    expect(screen.getByRole('option', { name: 'Nudeln' }).getAttribute('aria-selected')).toBe(
      'false',
    );

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('option')).toBeNull();
    expect((input as HTMLInputElement).value).toBe('');
  });

  it('applies custom modifiers through the + chip and toggles them as multi-select', async () => {
    const patched: string[] = [];
    let variant: string | null = null;
    stubListApi({
      onEntryPost: () =>
        entryView({ id: 'e5', name: 'Chips', nameNormalized: 'chips', categoryId: null }),
      onEntryPatch: (_url, body) => {
        patched.push(body);
        variant = (JSON.parse(body) as { variant: string }).variant || null;
        return entryView({ id: 'e5', name: 'Chips', nameNormalized: 'chips', variant });
      },
    });
    renderListPage();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Was brauchst du?'), 'chips');
    await user.click(await screen.findByRole('option', { name: /Nudeln/ }));

    await user.click(await screen.findByRole('button', { name: 'Eigene Variante' }));
    await user.type(screen.getByLabelText('Eigene Variante'), 'Lays, Paprika');
    await user.click(screen.getByRole('button', { name: 'Variante übernehmen' }));

    // A typed comma list lands as several modifiers at once.
    expect(JSON.parse(patched[0] ?? '{}')).toEqual({ variant: 'Lays, Paprika' });
    expect(await screen.findByText('Lays, Paprika', { selector: '[data-variant]' })).toBeDefined();

    // The catalogue variety joins the list instead of replacing it …
    await user.click(screen.getByRole('button', { name: 'Spaghetti' }));
    expect(JSON.parse(patched[1] ?? '{}')).toEqual({ variant: 'Lays, Paprika, Spaghetti' });

    // … and tapping an active modifier removes only that one.
    await user.click(await screen.findByRole('button', { name: 'Spaghetti' }));
    expect(JSON.parse(patched[2] ?? '{}')).toEqual({ variant: 'Lays, Paprika' });
  });

  it('adds parsed free text on submit', async () => {
    const posted: string[] = [];
    stubListApi({
      onEntryPost: (body) => {
        posted.push(body);
        return entryView({ id: 'e3', name: 'Hack', nameNormalized: 'hack' });
      },
    });
    renderListPage();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Was brauchst du?'), '500 g Hack');
    await user.click(screen.getByRole('button', { name: 'Drauf!' }));

    expect(posted).toHaveLength(1);
    expect(JSON.parse(posted[0] ?? '{}')).toEqual({ name: 'Hack', quantity: 500, unit: 'g' });
  });

  it('keeps an offline add as a local placeholder and queues the operation', async () => {
    // No POST route: the request fails like a network error.
    stubListApi();
    renderListPage();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Was brauchst du?'), '2 Eier');
    await user.click(screen.getByRole('button', { name: 'Drauf!' }));

    expect(await screen.findByText('Eier', { selector: '[data-entry-name]' })).toBeDefined();
    expect(pendingOps()).toHaveLength(1);
    expect(pendingOps()[0]).toMatchObject({
      type: 'entry.add',
      data: { listId: 'l1', name: 'Eier', quantity: 2 },
    });
  });

  it('moves a checked entry into the recent section', async () => {
    stubListApi({
      onCheck: () => entryView({ checkedAt: '2026-11-12T10:00:00.000Z', checkedById: 'u1' }),
    });
    renderListPage();
    const user = userEvent.setup();

    await screen.findByText('Milch');
    await user.click(screen.getByRole('button', { name: 'Abhaken' }));

    expect(await screen.findByText(/Zuletzt gekauft/)).toBeDefined();
    expect(screen.queryByText('Obst & Gemüse')).toBeNull();
  });
});

describe('entry editing', () => {
  it('saves only the changed fields and renders the updated entry', async () => {
    const patched: string[] = [];
    stubListApi({
      onEntryPatch: (_url, body) => {
        patched.push(body);
        return entryView({
          variant: 'Bio',
          categoryId: 'c6',
          quantities: [{ unit: 'g', quantity: 500 }],
        });
      },
    });
    renderListPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Bearbeiten: Milch' }));
    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    expect(nameInput.value).toBe('Milch');

    await user.type(screen.getByLabelText('Menge'), '500');
    await user.type(screen.getByLabelText('Einheit'), 'g');
    await user.type(screen.getByLabelText('Variante'), 'Bio');
    await user.selectOptions(screen.getByLabelText('Kategorie'), 'c6');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(patched).toHaveLength(1);
    expect(JSON.parse(patched[0] ?? '{}')).toEqual({
      variant: 'Bio',
      categoryId: 'c6',
      quantity: 500,
      unit: 'g',
    });
    expect(await screen.findByText('Bio')).toBeDefined();
    expect(screen.getByText('500 g', { selector: '[data-quantity]' })).toBeDefined();
    expect(screen.queryByLabelText('Name')).toBeNull();
  });

  it('edits the list icon and colour through the header form (#52)', async () => {
    const patched: string[] = [];
    stubListApi({
      onListPatch: (body) => {
        patched.push(body);
        return { ...LIST, icon: '🎁', color: '#2563eb' };
      },
    });
    renderListPage();
    const user = userEvent.setup();

    await screen.findByText('Milch');
    // By keyboard: once the menu closes, focus is in the name field.
    screen.getByRole('button', { name: 'Aktionen' }).focus();
    await user.keyboard('{Enter}');
    (await screen.findByRole('menuitem', { name: 'Bearbeiten' })).focus();
    await user.keyboard('{Enter}');
    const nameField = screen.getByLabelText('Name der Liste');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(nameField);
    await user.click(screen.getByRole('button', { name: 'Icon wählen' }));
    await user.click(screen.getByRole('button', { name: '🎁' }));
    await user.click(screen.getByRole('button', { name: 'Blau' }));
    await user.click(screen.getByRole('button', { name: 'Speichern' }));

    // Only the changed fields travel; the name stayed untouched.
    expect(JSON.parse(patched[0] ?? '{}')).toEqual({ icon: '🎁', color: '#2563eb' });
    // The header shows the picked icon once saved.
    expect(document.querySelector('h1 [data-list-icon] .openmoji')).not.toBeNull();
  });

  it('picks an item icon from the bundled set and sends it with the patch', async () => {
    const patched: string[] = [];
    stubListApi({
      onEntryPatch: (_url, body) => {
        patched.push(body);
        return entryView({ icon: '🥛' });
      },
    });
    renderListPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Bearbeiten: Milch' }));
    // No icon override yet: the toggle reads "Automatisch".
    const toggle = screen.getByRole('button', { name: 'Icon wählen' });
    expect(toggle.textContent).toBe('Automatisch');

    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: '🥛' }));
    // Picking closes the grid and shows the choice on the toggle.
    expect(screen.queryByRole('button', { name: '🥛' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(patched).toHaveLength(1);
    expect(JSON.parse(patched[0] ?? '{}')).toEqual({ icon: '🥛' });
  });

  it('queues the edit as an offline operation when the server is unreachable', async () => {
    stubListApi(); // no PATCH handler: the request fails like a network error
    renderListPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Bearbeiten: Milch' }));
    await user.type(screen.getByLabelText('Variante'), 'Bio');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(await screen.findByText('Bio')).toBeDefined();
    expect(pendingOps()).toHaveLength(1);
    expect(pendingOps()[0]).toMatchObject({
      type: 'entry.setFields',
      data: { listId: 'l1', entryId: 'e1', fields: { variant: 'Bio' } },
    });
  });

  it('cancels without a request when nothing changed', async () => {
    const patched: string[] = [];
    stubListApi({
      onEntryPatch: (_url, body) => {
        patched.push(body);
        return entryView({});
      },
    });
    renderListPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Bearbeiten: Milch' }));
    await user.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(patched).toHaveLength(0);
    expect(screen.queryByLabelText('Name')).toBeNull();
  });
});

describe('notes', () => {
  it('shows the note on tiles and offers the last note in the drawer', async () => {
    const patched: string[] = [];
    stubListApi({
      entries: [entryView({ icon: '🥛', note: 'die gute' })],
      onEntryPost: () =>
        entryView({ id: 'e8', name: 'Nudeln', nameNormalized: 'nudeln', note: null }),
      onEntryPatch: (_url, body) => {
        patched.push(body);
        return entryView({ id: 'e8', name: 'Nudeln', nameNormalized: 'nudeln', note: 'al dente' });
      },
    });
    localStorage.setItem('drauf.list-view', 'tiles');
    renderListPage();
    const user = userEvent.setup();

    expect(await screen.findByText(/die gute/)).toBeDefined();

    await user.type(screen.getByLabelText('Was brauchst du?'), 'nud');
    await user.click(await screen.findByRole('option', { name: /Nudeln/ }));

    const pill = await screen.findByRole('button', { name: /Letzte Notiz.*al dente/ });
    await user.click(pill);
    expect(JSON.parse(patched[0] ?? '{}')).toEqual({ note: 'al dente' });
    // Once the entry has a note, the pill disappears and the note shows.
    expect(screen.queryByRole('button', { name: /Letzte Notiz/ })).toBeNull();
    expect(await screen.findByText(/al dente/, { selector: '[data-drawer-note]' })).toBeDefined();
  });
});

describe('tile view', () => {
  it('switches to tiles, persists the choice and checks off on tap', async () => {
    stubListApi({
      entries: [entryView({ icon: '🥛' })],
      onCheck: () => entryView({ icon: '🥛', checkedAt: '2026-11-12T10:00:00.000Z' }),
    });
    renderListPage();
    const user = userEvent.setup();

    await screen.findByText('Milch');
    await user.click(screen.getByRole('button', { name: 'Als Kacheln anzeigen' }));

    expect(localStorage.getItem('drauf.list-view')).toBe('tiles');
    expect(document.querySelector('[data-view="tiles"]')).not.toBeNull();
    // Scoped to the tile: the category header carries its own icon now (#71).
    const icon = document.querySelector('[data-view="tiles"] .openmoji') as HTMLElement;
    expect(icon.style.getPropertyValue('--openmoji-url')).toBe('url(/openmoji/1F95B.svg)');

    await user.click(screen.getByRole('button', { name: 'Abhaken: Milch' }));
    expect(await screen.findByText(/Zuletzt gekauft/)).toBeDefined();
  });

  it('starts in tile view when previously chosen', async () => {
    localStorage.setItem('drauf.list-view', 'tiles');
    stubListApi();
    renderListPage();

    await screen.findByText('Milch');
    expect(document.querySelector('[data-view="tiles"]')).not.toBeNull();
  });
});

describe('flags and the details editor', () => {
  function stubWithPatchReducer() {
    const patched: string[] = [];
    let current = entryView({ id: 'e7', name: 'Nudeln', nameNormalized: 'nudeln' });
    stubListApi({
      onEntryPost: () => current,
      onEntryPatch: (_url, body) => {
        patched.push(body);
        const fields = JSON.parse(body) as {
          quantity?: number;
          unit?: string;
          count?: number;
          variant?: string;
          flags?: string;
        };
        current = {
          ...current,
          ...(fields.variant === undefined ? {} : { variant: fields.variant || null }),
          ...(fields.flags === undefined ? {} : { flags: fields.flags || null }),
          ...(fields.quantity !== undefined || fields.count !== undefined
            ? {
                quantities: [
                  {
                    unit: fields.unit === '' || fields.unit === undefined ? null : fields.unit,
                    quantity: fields.quantity ?? fields.count ?? 0,
                    ...(fields.quantity !== undefined && fields.count !== undefined
                      ? { count: fields.count }
                      : {}),
                  },
                ],
              }
            : fields.unit !== undefined
              ? { quantities: [] }
              : {}),
        };
        return current;
      },
    });
    return patched;
  }

  async function openDetails(user: ReturnType<typeof userEvent.setup>) {
    await user.type(await screen.findByLabelText('Was brauchst du?'), 'nud');
    await user.click(await screen.findByRole('option', { name: /Nudeln/ }));
    await screen.findByLabelText('Nächster Artikel …');
  }

  it('toggles fixed flags and shows them as badges', async () => {
    const patched = stubWithPatchReducer();
    renderListPage();
    const user = userEvent.setup();
    await openDetails(user);

    await user.click(screen.getByRole('button', { name: 'Dringend' }));
    expect(JSON.parse(patched[0] ?? '{}')).toEqual({ flags: 'Dringend' });
    expect(await screen.findByText('Dringend', { selector: '[data-flag]' })).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Angebot' }));
    expect(JSON.parse(patched[1] ?? '{}')).toEqual({ flags: 'Dringend, Angebot' });
  });

  it('parses the details text field live in both directions', async () => {
    const patched = stubWithPatchReducer();
    renderListPage();
    const user = userEvent.setup();
    await openDetails(user);

    await user.click(screen.getByRole('button', { name: 'Eigene Details bearbeiten' }));
    const field = screen.getByLabelText('Details') as HTMLInputElement;
    expect(field.value).toBe('');

    await user.type(field, '3, 3-lagig, sehr weich');
    // The count chip reflects the field immediately, before any request.
    expect(screen.getByRole('button', { name: '3' }).getAttribute('aria-pressed')).toBe('true');

    // Tapping a chip while the field is open edits the text, not the entry.
    await user.click(screen.getByRole('button', { name: '500 g' }));
    expect(field.value).toBe('3, 500 g, 3-lagig, sehr weich');

    // Closing flushes one PATCH with everything parsed from the field.
    await user.click(screen.getByRole('button', { name: 'Details schließen' }));
    expect(JSON.parse(patched[patched.length - 1] ?? '{}')).toEqual({
      quantity: 500,
      unit: 'g',
      count: 3,
      variant: '3-lagig, sehr weich',
    });
  });
});

describe('deleting through the editor', () => {
  afterEach(() => {
    resetAuthForTests();
  });

  it('removes the entry via the edit form', async () => {
    const deleted: string[] = [];
    stubFetch((url, init) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/lists/l1' && method === 'GET') {
        return fakeResponse(200, LIST);
      }
      if (url === '/api/lists/l1/entries' && method === 'GET') {
        return fakeResponse(200, [entryView({})]);
      }
      if (url === '/api/categories') return fakeResponse(200, CATEGORIES);
      if (url === '/api/stores') return fakeResponse(200, []);
      if (url === '/api/lists/l1/entries/e1' && method === 'DELETE') {
        deleted.push(url);
        return fakeResponse(204, {});
      }
      return undefined;
    });
    renderListPage();
    const user = userEvent.setup();

    // No delete on the row itself anymore — it lives in the editor.
    await screen.findByText('Milch');
    expect(screen.queryByRole('button', { name: 'Eintrag löschen' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Bearbeiten: Milch' }));
    await user.click(await screen.findByRole('button', { name: 'Eintrag löschen' }));

    expect(deleted).toHaveLength(1);
    expect(screen.queryByText('Milch')).toBeNull();
    expect(screen.queryByLabelText('Name')).toBeNull();
  });

  it('shares and unshares the list per household member as the owner (#129)', async () => {
    // The exact shape the server sends (ListMemberUser): userId, not id —
    // the 0.1.21/22 checkbox bug came from a fixture matching the wrong type.
    let listState: ListDetail = {
      ...LIST,
      members: [{ userId: 'u1', username: 'christian', displayName: 'Christian', avatarUrl: null }],
    };
    const memberCalls: Array<{ method: string; url: string }> = [];
    stubFetch((url, init) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/auth/login' && method === 'POST') {
        return fakeResponse(200, {
          accessToken: 'at',
          refreshToken: 'rt',
          user: { id: 'u1', username: 'christian', displayName: 'Christian', isAdmin: false },
        });
      }
      if (url === '/api/lists/l1' && method === 'GET') return fakeResponse(200, listState);
      if (url === '/api/lists/l1/entries' && method === 'GET') return fakeResponse(200, []);
      if (url === '/api/categories') return fakeResponse(200, CATEGORIES);
      if (url === '/api/stores') return fakeResponse(200, []);
      if (url === '/api/households/me') {
        return fakeResponse(200, {
          id: 'h1',
          name: 'Zuhause',
          members: [
            { userId: 'u1', username: 'christian', displayName: 'Christian', avatarUrl: null },
            { userId: 'u2', username: 'resi', displayName: 'Resi', avatarUrl: null },
          ],
        });
      }
      if (url === '/api/lists/l1/members/u2' && method === 'PUT') {
        memberCalls.push({ method, url });
        listState = {
          ...listState,
          members: [
            ...listState.members,
            { userId: 'u2', username: 'resi', displayName: 'Resi', avatarUrl: null },
          ],
        };
        return fakeResponse(204, undefined);
      }
      return undefined;
    });
    await loginLocal('christian', 'correct-horse-battery');
    renderListPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Aktionen' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mitglieder' }));
    const resi = screen.getByLabelText('Mitglied: Resi') as HTMLInputElement;
    expect(resi.checked).toBe(false);
    // An existing member shows checked — the assertion the 0.1.21 bug needed.
    const christianBox = screen.getByLabelText('Mitglied: Christian') as HTMLInputElement;
    expect(christianBox.checked).toBe(true);
    // The owner's own row stays fixed.
    expect(christianBox.disabled).toBe(true);

    await user.click(resi);
    expect(memberCalls).toEqual([{ method: 'PUT', url: '/api/lists/l1/members/u2' }]);
    await screen.findByText('Inhaber');
    expect((screen.getByLabelText('Mitglied: Resi') as HTMLInputElement).checked).toBe(true);
  });

  it('caps "Zuletzt gekauft", shows all-done, hides flags on bought items', async () => {
    const checked = Array.from({ length: 25 }, (_, index) =>
      entryView({
        id: `done-${index}`,
        name: `Artikel ${index}`,
        nameNormalized: `artikel ${index}`,
        flags: index === 24 ? 'Angebot' : null,
        checkedAt: `2026-11-29T10:00:${String(index).padStart(2, '0')}Z`,
        checkedById: 'u1',
      }),
    );
    stubListApi({ entries: checked });
    const { container } = renderListPage();
    const user = userEvent.setup();

    // All items bought: the centered all-done state, not "list is empty".
    expect(await screen.findByText('Alles erledigt')).toBeTruthy();
    expect(screen.queryByText(/Diese Liste ist leer/)).toBeNull();

    // The summary counts all 25, the section renders only the newest 20.
    await user.click(screen.getByText(/Zuletzt gekauft/));
    expect(screen.getByText('(25)')).toBeTruthy();
    expect(container.querySelectorAll('[data-recent] [data-entry]')).toHaveLength(20);
    expect(screen.getByText(/Nur die letzten 20/)).toBeTruthy();

    // Flags are shopping aids: bought items don't render them.
    const flagged = screen.getByText('Artikel 24').closest('[data-entry]');
    expect(flagged?.hasAttribute('data-checked')).toBe(true);
    expect(flagged?.querySelector('[data-flag]')).toBeNull();
  });

  it('reverts the optimistic member toggle when the write fails', async () => {
    stubFetch((url, init) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/auth/login' && method === 'POST') {
        return fakeResponse(200, {
          accessToken: 'at',
          refreshToken: 'rt',
          user: { id: 'u1', username: 'christian', displayName: 'Christian', isAdmin: false },
        });
      }
      if (url === '/api/lists/l1' && method === 'GET') {
        return fakeResponse(200, { ...LIST, members: [] });
      }
      if (url === '/api/lists/l1/entries' && method === 'GET') return fakeResponse(200, []);
      if (url === '/api/categories') return fakeResponse(200, CATEGORIES);
      if (url === '/api/stores') return fakeResponse(200, []);
      if (url === '/api/households/me') {
        return fakeResponse(200, {
          id: 'h1',
          name: 'Zuhause',
          members: [
            { userId: 'u1', username: 'christian', displayName: 'Christian', avatarUrl: null },
            { userId: 'u2', username: 'resi', displayName: 'Resi', avatarUrl: null },
          ],
        });
      }
      // The PUT fails like a network error; the list GET keeps answering.
      return undefined;
    });
    await loginLocal('christian', 'correct-horse-battery');
    renderListPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Aktionen' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mitglieder' }));
    await user.click(screen.getByLabelText('Mitglied: Resi'));

    // The server's truth wins: the box falls back to unchecked, with an error.
    expect(await screen.findByText('Das hat nicht geklappt. Bitte erneut versuchen.')).toBeTruthy();
    expect((screen.getByLabelText('Mitglied: Resi') as HTMLInputElement).checked).toBe(false);
  });
});
