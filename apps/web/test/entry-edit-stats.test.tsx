import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { EntryView, StoreWithOrder } from '../src/api/types';
import { EntryEditForm } from '../src/components/EntryEditForm';
import { fakeResponse, stubFetch } from './fake-fetch';

const ENTRY: EntryView = {
  id: 'e1',
  listId: 'l1',
  name: 'Milch',
  nameNormalized: 'milch',
  variant: null,
  flags: null,
  note: null,
  categoryId: null,
  storeId: null,
  fieldTimes: null,
  checkedAt: null,
  checkedById: null,
  createdAt: '',
  quantities: [],
  portions: [],
  icon: null,
};

function renderForm() {
  return render(
    <EntryEditForm entry={ENTRY} categories={[]} onSave={() => {}} onCancel={() => {}} />,
  );
}

describe('EntryEditForm purchase line (#87)', () => {
  it('shows times bought and the last purchase', async () => {
    stubFetch((url) =>
      url === '/api/catalog/stats?name=Milch'
        ? fakeResponse(200, {
            timesBought: 3,
            lastBoughtAt: new Date(Date.now() - 86_400_000).toISOString(),
            medianIntervalDays: 7,
          })
        : undefined,
    );
    renderForm();
    expect(await screen.findByText('3× gekauft · zuletzt gestern')).toBeTruthy();
  });

  it('lists recipe provenance per portion (#117)', async () => {
    stubFetch((url) =>
      url.startsWith('/api/catalog/stats')
        ? fakeResponse(200, { timesBought: 0, lastBoughtAt: null, medianIntervalDays: null })
        : undefined,
    );
    render(
      <EntryEditForm
        entry={{
          ...ENTRY,
          portions: [
            {
              id: 'p1',
              entryId: 'e1',
              quantity: 500,
              unit: 'g',
              count: null,
              origin: 'recipe',
              sourceTitle: 'Lasagne',
              sourceDate: '2026-12-03',
              addedById: null,
              createdAt: '',
              updatedAt: null,
            },
            {
              id: 'p2',
              entryId: 'e1',
              quantity: 1,
              unit: 'l',
              count: null,
              origin: 'manual',
              sourceTitle: null,
              sourceDate: null,
              addedById: null,
              createdAt: '',
              updatedAt: null,
            },
          ],
        }}
        categories={[]}
        onSave={() => {}}
        onCancel={() => {}}
      />,
    );

    // The recipe portion renders amount, title and date; the manual one stays unlisted.
    expect(await screen.findByText(/^500 g — Lasagne · /)).toBeTruthy();
    expect(screen.queryByText(/1 l —/)).toBeNull();
  });

  it('shows the never-bought hint', async () => {
    stubFetch((url) =>
      url === '/api/catalog/stats?name=Milch'
        ? fakeResponse(200, { timesBought: 0, lastBoughtAt: null, medianIntervalDays: null })
        : undefined,
    );
    renderForm();
    expect(await screen.findByText('Noch nie gekauft')).toBeTruthy();
  });
});

const STORES: StoreWithOrder[] = [
  {
    id: 'rewe',
    householdId: 'h1',
    name: 'Rewe',
    createdAt: '',
    categoryOrder: [],
    excludedCategoryIds: [],
  },
  {
    id: 'kaufland',
    householdId: 'h1',
    name: 'Kaufland',
    createdAt: '',
    categoryOrder: [],
    excludedCategoryIds: [],
  },
];

function stubStats(preferredStoreId: string | null) {
  stubFetch((url) =>
    url.startsWith('/api/catalog/stats')
      ? fakeResponse(200, {
          timesBought: 0,
          lastBoughtAt: null,
          medianIntervalDays: null,
          preferredStoreId,
        })
      : undefined,
  );
}

describe('EntryEditForm store preference', () => {
  async function pickStore(name: string, entry: EntryView = ENTRY) {
    const onSave = vi.fn();
    render(
      <EntryEditForm
        entry={entry}
        categories={[]}
        stores={STORES}
        onSave={onSave}
        onCancel={() => {}}
      />,
    );
    // Wait for the stats (and with them the preference) to arrive.
    await screen.findByText('Noch nie gekauft');
    await userEvent.selectOptions(screen.getByLabelText('Laden'), name);
    return onSave;
  }

  it('remembers the first store picked for an item by default', async () => {
    stubStats(null);
    const onSave = await pickStore('Rewe');
    expect(
      screen
        .getByRole('switch', { name: 'Für dieses Produkt merken' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave).toHaveBeenCalledWith({ storeId: 'rewe', rememberStore: true });
  });

  it('saves a one-off store when the switch is turned off', async () => {
    stubStats(null);
    const onSave = await pickStore('Rewe');
    const remember = screen.getByRole('switch', { name: 'Für dieses Produkt merken' });
    await userEvent.click(remember);
    expect(remember.getAttribute('aria-checked')).toBe('false');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave).toHaveBeenCalledWith({ storeId: 'rewe' });
  });

  it('treats a different store as a one-off when a preference exists', async () => {
    stubStats('rewe');
    const onSave = await pickStore('Kaufland', { ...ENTRY, storeId: 'rewe' });
    expect(
      screen
        .getByRole('switch', { name: 'Für dieses Produkt merken' })
        .getAttribute('aria-checked'),
    ).toBe('false');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave).toHaveBeenCalledWith({ storeId: 'kaufland' });
  });

  it('hides the remember option when it would change nothing', async () => {
    stubStats('rewe');
    await pickStore('Rewe');
    expect(screen.queryByRole('switch', { name: 'Für dieses Produkt merken' })).toBeNull();
  });
});
