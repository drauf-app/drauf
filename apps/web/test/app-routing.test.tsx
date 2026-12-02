import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { initAuth, resetAuthForTests } from '../src/auth/store';
import { fakeResponse, stubFetch } from './fake-fetch';

// The other tests mount pages inside a MemoryRouter; this one boots the
// real App with its BrowserRouter and nested route tree, the way main.tsx
// does, so router upgrades are covered end to end.
describe('App routing', () => {
  afterEach(() => {
    resetAuthForTests();
    window.history.replaceState(null, '', '/');
  });

  it('sends a signed-out visitor from a protected page to the login', async () => {
    stubFetch((url) =>
      url === '/api/auth/providers'
        ? fakeResponse(200, { localLogin: true, oidc: false })
        : undefined,
    );
    try {
      localStorage.clear();
    } catch {
      // No stored session either way.
    }
    window.history.replaceState(null, '', '/lists/l1/print');
    await initAuth();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Anmelden' })).toBeDefined();
    expect(window.location.pathname).toBe('/login');
  });
});
