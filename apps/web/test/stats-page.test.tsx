import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { HouseholdStats } from '../src/api/stats';
import { StatsPage } from '../src/pages/StatsPage';
import { fakeResponse, stubFetch } from './fake-fetch';

const STATS: HouseholdStats = {
  shopping: {
    since: '2026-11-29T10:00:00.000Z',
    totalPurchases: 4,
    topItems: [
      { name: 'Milch', nameNormalized: 'milch', timesBought: 3, lastBoughtAt: '2026-11-29' },
      { name: 'Brot', nameNormalized: 'brot', timesBought: 1, lastBoughtAt: '2026-11-28' },
    ],
    topItems30d: [
      { name: 'Milch', nameNormalized: 'milch', timesBought: 2, lastBoughtAt: '2026-11-29' },
    ],
    byCategory: [
      { name: 'Kühlregal & Molkerei', count: 3 },
      { name: null, count: 1 },
    ],
    byWeekday: [0, 1, 0, 2, 0, 1, 0],
  },
  cooking: {
    topRecipes: [
      {
        label: 'Lasagne',
        link: null,
        count: 2,
        lastCookedAt: '2026-11-27',
      },
      {
        label: 'Curry',
        link: 'https://example.com/r/1',
        count: 1,
        lastCookedAt: '2026-11-28',
      },
    ],
    byCook: [{ userId: 'u1', displayName: 'Christian', count: 2 }],
    distinctRecipes30d: 2,
  },
};

describe('StatsPage (#89)', () => {
  it('renders shopping and cooking cards with ranked bars', async () => {
    stubFetch((url) => (url === '/api/stats' ? fakeResponse(200, STATS) : undefined));
    const { container } = render(<StatsPage />);
    const user = userEvent.setup();

    // Default period: last 30 days.
    expect(await screen.findByText('Milch')).toBeTruthy();
    expect(screen.queryByText('Brot')).toBeNull();
    await user.selectOptions(screen.getByLabelText('Zeitraum'), 'all');
    expect(screen.getByText('Brot')).toBeTruthy();

    expect(screen.getByText('Ohne Kategorie')).toBeTruthy();
    expect(screen.getByText('Lasagne')).toBeTruthy();
    const curry = screen.getByText('Curry') as HTMLAnchorElement;
    expect(curry.href).toBe('https://example.com/r/1');
    expect(screen.getByText('Christian')).toBeTruthy();
    expect(screen.getByText(/2 verschiedene Gerichte/)).toBeTruthy();
    // Bars scale against the maximum value.
    const fills = [...container.querySelectorAll('[data-stat-bars] [data-stat-bar-fill]')];
    expect(fills.length).toBeGreaterThan(0);
    expect((fills[0] as HTMLElement).style.width).toBe('100%');
  });

  it('shows the gentle empty states', async () => {
    stubFetch((url) =>
      url === '/api/stats'
        ? fakeResponse(200, {
            shopping: {
              since: null,
              totalPurchases: 0,
              topItems: [],
              topItems30d: [],
              byCategory: [],
              byWeekday: [0, 0, 0, 0, 0, 0, 0],
            },
            cooking: { topRecipes: [], byCook: [], distinctRecipes30d: 0 },
          })
        : undefined,
    );
    render(<StatsPage />);

    expect(await screen.findByText(/füllt sich mit jedem Einkauf/)).toBeTruthy();
    expect(screen.getByText('Noch keine Einträge im Wochenplan.')).toBeTruthy();
  });
});
