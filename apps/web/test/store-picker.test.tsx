import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { StoreWithOrder } from '../src/api/types';
import { StorePicker } from '../src/components/StorePicker';

const STORES: StoreWithOrder[] = ['Rewe', 'Kaufland'].map((name) => ({
  id: name.toLowerCase(),
  householdId: 'h1',
  name,
  createdAt: '',
  categoryOrder: [],
  excludedCategoryIds: [],
}));

describe('StorePicker', () => {
  it('shows an icon-only trigger for the household order and lists Standard first', async () => {
    const onSelect = vi.fn();
    render(<StorePicker stores={STORES} selectedId={null} onSelect={onSelect} />);
    const user = userEvent.setup();

    const trigger = screen.getByRole('button', { name: 'Laden: Standard' });
    expect(trigger.textContent).toBe('');
    await user.click(trigger);

    const items = await screen.findAllByRole('menuitemradio');
    expect(items.map((item) => item.textContent)).toEqual(['Standard', 'Rewe', 'Kaufland']);
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
    ]);

    await user.click(screen.getByRole('menuitemradio', { name: 'Kaufland' }));
    expect(onSelect).toHaveBeenCalledWith('kaufland');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('names the selected store on the trigger and switches back to Standard', async () => {
    const onSelect = vi.fn();
    render(<StorePicker stores={STORES} selectedId="rewe" onSelect={onSelect} />);
    const user = userEvent.setup();

    const trigger = screen.getByRole('button', { name: 'Laden: Rewe' });
    expect(trigger.textContent).toBe('Rewe');
    await user.click(trigger);
    // Picking the current store again changes nothing.
    await user.click(await screen.findByRole('menuitemradio', { name: 'Rewe' }));
    expect(onSelect).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    await user.click(trigger);
    await user.click(await screen.findByRole('menuitemradio', { name: 'Standard' }));
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it('closes on Escape', async () => {
    render(<StorePicker stores={STORES} selectedId={null} onSelect={() => {}} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Laden: Standard' }));
    expect(await screen.findByRole('menu')).toBeDefined();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });
});
