import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { EntryView } from '../src/api/types';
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
