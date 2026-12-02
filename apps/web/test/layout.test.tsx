import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import type { PublicUser } from '../src/api/types';
import { loginLocal, resetAuthForTests } from '../src/auth/store';
import { Layout } from '../src/components/Layout';
import { fakeResponse, stubFetch } from './fake-fetch';

function publicUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'user-1',
    username: 'resi',
    displayName: 'Resi',
    isAdmin: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    avatarUrl: null,
    hasPassword: true,
    ...overrides,
  };
}

async function renderSignedIn(user: PublicUser, path = '/') {
  const requests = stubFetch((url, init) => {
    if (url === '/api/auth/login' && init?.method === 'POST') {
      return fakeResponse(200, { accessToken: 'at', refreshToken: 'rt', user });
    }
    if (url === '/api/auth/logout' && init?.method === 'POST') {
      return fakeResponse(204, undefined);
    }
    return undefined;
  });
  await loginLocal('resi', 'correct-horse-battery');
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<p>Listen-Seite</p>} />
          <Route path="/lists/:id" element={<p>Eine Liste</p>} />
          <Route path="/stores" element={<p>Läden-Seite</p>} />
        </Route>
        <Route path="/login" element={<p>Login-Seite</p>} />
      </Routes>
    </MemoryRouter>,
  );
  return requests;
}

describe('Layout header', () => {
  afterEach(() => {
    resetAuthForTests();
  });

  it('lists every page in the ☰ menu and keeps the account in the avatar menu', async () => {
    await renderSignedIn(publicUser());
    const nav = screen.getByRole('navigation');
    expect(nav.querySelector('a[href="/"]')?.textContent).toBe('Listen');
    expect(nav.querySelector('a[href="/plan"]')?.textContent).toBe('Wochenplan');

    await userEvent.click(screen.getByRole('button', { name: 'Menü' }));
    const pages = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
    expect(pages).toEqual(['Listen', 'Wochenplan', 'Läden', 'Import', 'Statistik']);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    await userEvent.click(screen.getByRole('button', { name: 'Konto' }));
    const account = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
    expect(account).toEqual(['Profil', 'Abmelden']);
  });

  it('marks the lists tab on a single list as well', async () => {
    await renderSignedIn(publicUser(), '/lists/l1');
    const tab = screen.getByRole('link', { name: 'Listen' });
    expect(tab.getAttribute('aria-current')).toBe('page');
    expect(
      screen.getByRole('link', { name: 'Wochenplan' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('offers the settings to admins only', async () => {
    await renderSignedIn(publicUser({ isAdmin: true }));
    await userEvent.click(screen.getByRole('button', { name: 'Menü' }));
    expect(await screen.findByRole('menuitem', { name: 'Einstellungen' })).toBeDefined();
  });

  it('navigates from a menu link and marks the current page', async () => {
    await renderSignedIn(publicUser());
    await userEvent.click(screen.getByRole('button', { name: 'Menü' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Läden' }));
    expect(await screen.findByText('Läden-Seite')).toBeDefined();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    await userEvent.click(screen.getByRole('button', { name: 'Menü' }));
    const current = await screen.findByRole('menuitem', { name: 'Läden' });
    expect(current.getAttribute('aria-current')).toBe('page');
  });

  it('logs out from the avatar menu', async () => {
    const requests = await renderSignedIn(publicUser());
    await userEvent.click(screen.getByRole('button', { name: 'Konto' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Abmelden' }));
    expect(await screen.findByText('Login-Seite')).toBeDefined();
    expect(requests.some((request) => request.url === '/api/auth/logout')).toBe(true);
  });
});
