import { afterEach, describe, expect, it } from 'vitest';
import { MAX_FAILED_LOGINS } from '../src/auth/login-throttle.js';
import type { Config } from '../src/config.js';
import { createLocalUser } from '../src/users/service.js';
import { createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'correct-horse-battery';

describe('internet-exposure hardening (#140)', () => {
  let ctx: TestApp;

  async function setup(overrides: Partial<Config> = {}): Promise<void> {
    ctx = await createTestApp(overrides);
    const created = await createLocalUser(ctx.database, {
      username: 'admin',
      password: PASSWORD,
      displayName: 'Admin',
      isAdmin: true,
    });
    if (!created.ok) throw new Error('fixture user not created');
  }

  function loginFrom(
    password: string,
    client: { remoteAddress?: string; forwardedFor?: string },
    username = 'admin',
  ) {
    return ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username, password },
      ...(client.remoteAddress === undefined ? {} : { remoteAddress: client.remoteAddress }),
      headers: client.forwardedFor === undefined ? {} : { 'x-forwarded-for': client.forwardedFor },
    });
  }

  async function lockOut(client: { remoteAddress?: string; forwardedFor?: string }) {
    for (let i = 1; i < MAX_FAILED_LOGINS; i += 1) {
      expect((await loginFrom('wrong-password-x', client)).statusCode).toBe(401);
    }
    expect((await loginFrom('wrong-password-x', client)).json()).toEqual({
      error: 'account_locked',
    });
  }

  afterEach(async () => {
    await ctx.close();
  });

  describe('login lockout per (client, username)', () => {
    it('locks the attacking client only, never the victim', async () => {
      await setup();
      await lockOut({ remoteAddress: '203.0.113.9' });
      // The attacker stays locked, even with the right password.
      expect((await loginFrom(PASSWORD, { remoteAddress: '203.0.113.9' })).statusCode).toBe(403);
      // The real user elsewhere is unaffected.
      expect((await loginFrom(PASSWORD, { remoteAddress: '198.51.100.7' })).statusCode).toBe(200);
    });

    it('locks unknown usernames the same way, so a lock reveals no account', async () => {
      await setup();
      for (let i = 1; i < MAX_FAILED_LOGINS; i += 1) {
        await loginFrom('whatever-pass', { remoteAddress: '203.0.113.9' }, 'nobody');
      }
      const locked = await loginFrom('whatever-pass', { remoteAddress: '203.0.113.9' }, 'nobody');
      expect(locked.statusCode).toBe(403);
      expect(locked.json()).toEqual({ error: 'account_locked' });
    });
  });

  describe('TRUST_PROXY', () => {
    it('ignores X-Forwarded-For when off: everyone behind the proxy shares one lockout', async () => {
      await setup({ trustProxy: false });
      await lockOut({ forwardedFor: '203.0.113.9' });
      expect((await loginFrom(PASSWORD, { forwardedFor: '198.51.100.7' })).statusCode).toBe(403);
    });

    it('uses the forwarded client address when on', async () => {
      await setup({ trustProxy: true });
      await lockOut({ forwardedFor: '203.0.113.9' });
      expect((await loginFrom(PASSWORD, { forwardedFor: '198.51.100.7' })).statusCode).toBe(200);
    });

    it('keys the login rate limit on the forwarded client', async () => {
      await setup({ trustProxy: true });
      for (let i = 0; i < 10; i += 1) {
        await loginFrom('wrong-password-x', { forwardedFor: '203.0.113.9' }, `u${i}`);
      }
      expect(
        (await loginFrom('wrong-password-x', { forwardedFor: '203.0.113.9' }, 'u10')).statusCode,
      ).toBe(429);
      // Another client behind the same proxy keeps its own budget.
      expect((await loginFrom(PASSWORD, { forwardedFor: '198.51.100.7' })).statusCode).toBe(200);
    });

    it('accepts a hop count', async () => {
      await setup({ trustProxy: 1 });
      await lockOut({ forwardedFor: '203.0.113.9' });
      expect((await loginFrom(PASSWORD, { forwardedFor: '198.51.100.7' })).statusCode).toBe(200);
    });
  });

  describe('response headers', () => {
    it('sends nosniff and no-referrer on API responses, HSTS only over HTTPS', async () => {
      await setup({ trustProxy: true });
      const plain = await ctx.app.inject({ method: 'GET', url: '/api/auth/providers' });
      expect(plain.headers['x-content-type-options']).toBe('nosniff');
      expect(plain.headers['referrer-policy']).toBe('no-referrer');
      expect(plain.headers['strict-transport-security']).toBeUndefined();

      const tls = await ctx.app.inject({
        method: 'GET',
        url: '/api/auth/providers',
        headers: { 'x-forwarded-proto': 'https' },
      });
      expect(tls.headers['strict-transport-security']).toBe('max-age=15552000');
    });

    it('does not trust X-Forwarded-Proto without TRUST_PROXY', async () => {
      await setup({ trustProxy: false });
      const spoofed = await ctx.app.inject({
        method: 'GET',
        url: '/api/auth/providers',
        headers: { 'x-forwarded-proto': 'https' },
      });
      expect(spoofed.headers['strict-transport-security']).toBeUndefined();
    });
  });

  describe('rate limits on the remaining auth routes', () => {
    it('limits logout', async () => {
      await setup();
      let last = 0;
      for (let i = 0; i < 61; i += 1) {
        last = (
          await ctx.app.inject({
            method: 'POST',
            url: '/api/auth/logout',
            payload: { refreshToken: 'not-a-token' },
          })
        ).statusCode;
      }
      expect(last).toBe(429);
    });

    it('limits the OIDC callback', async () => {
      await setup();
      let last = 0;
      for (let i = 0; i < 31; i += 1) {
        last = (await ctx.app.inject({ method: 'GET', url: '/api/auth/oidc/callback' })).statusCode;
      }
      expect(last).toBe(429);
    });
  });

  it('refuses password changes while local login is off', async () => {
    await setup();
    const login = await loginFrom(PASSWORD, {});
    const { accessToken } = login.json() as { accessToken: string };
    await ctx.close();

    // The check runs before the account lookup, so a valid token signed with
    // the same secret is all the second instance needs.
    await setup({ localLoginEnabled: false });
    const response = await ctx.app.inject({
      method: 'PUT',
      url: '/api/auth/password',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { currentPassword: PASSWORD, newPassword: 'another-long-password' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'local_login_disabled' });
  });

  it('rejects bodies over the global 1 MiB limit', async () => {
    await setup();
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'x'.repeat(1024 * 1024) },
    });
    expect(response.statusCode).toBe(413);
  });
});
