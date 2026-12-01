import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RemoteConfig } from '../src/config.js';
import { createLocalUser } from '../src/users/service.js';
import { createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'correct-horse-battery';

const remoteConfig: RemoteConfig = {
  signalUrl: 'wss://relay.example/v1',
  iceServers: [{ urls: ['stun:stun.example:3478'] }],
  cloudflareTurn: undefined,
};

describe('remote access administration (#142)', () => {
  let ctx: TestApp;
  let admin: { authorization: string };
  let member: { authorization: string };

  async function login(username: string, isAdmin: boolean): Promise<{ authorization: string }> {
    await createLocalUser(ctx.database, {
      username,
      password: PASSWORD,
      displayName: username,
      isAdmin,
    });
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username, password: PASSWORD },
    });
    return {
      authorization: `Bearer ${(response.json() as { accessToken: string }).accessToken}`,
    };
  }

  describe('with REMOTE_ENABLED', () => {
    beforeEach(async () => {
      ctx = await createTestApp({ remote: remoteConfig });
      admin = await login('admin', true);
      member = await login('member', false);
    });

    afterEach(async () => {
      await ctx.close();
    });

    it('requires an admin session', async () => {
      const anonymous = await ctx.app.inject({ method: 'GET', url: '/api/admin/remote/status' });
      expect(anonymous.statusCode).toBe(401);
      const asMember = await ctx.app.inject({
        method: 'GET',
        url: '/api/admin/remote/status',
        headers: member,
      });
      expect(asMember.statusCode).toBe(403);
    });

    it('reports status without the signaling client running', async () => {
      const response = await ctx.app.inject({
        method: 'GET',
        url: '/api/admin/remote/status',
        headers: admin,
      });
      expect(response.statusCode).toBe(200);
      const status = response.json() as Record<string, unknown>;
      expect(status.enabled).toBe(true);
      // inject() never listens, so the service was not started.
      expect(status.running).toBe(false);
      expect(typeof status.instanceId).toBe('string');
      expect((status.instanceId as string).length).toBe(22);
      expect(status.turn).toEqual({
        state: 'unconfigured',
        lastMintAt: null,
        lastError: null,
        lastErrorAt: null,
      });
    });

    it('pairs, lists and revokes devices', async () => {
      const created = await ctx.app.inject({
        method: 'POST',
        url: '/api/admin/remote/devices',
        headers: admin,
        payload: { name: 'Christians iPhone' },
      });
      expect(created.statusCode).toBe(201);
      const body = created.json() as {
        device: { id: string; name: string; connected: boolean };
        pairing: Record<string, unknown>;
      };
      expect(body.device.name).toBe('Christians iPhone');
      expect(body.device.connected).toBe(false);
      expect(body.pairing.v).toBe(1);
      expect(body.pairing.type).toBe('drauf-remote');
      expect(body.pairing.device).toBe(body.device.id);
      expect((body.pairing.instance as string).length).toBe(22);
      expect(Buffer.from(body.pairing.psk as string, 'base64url').length).toBe(32);
      expect(body.pairing.signalUrl).toBe(remoteConfig.signalUrl);
      expect(body.pairing.iceServers).toEqual(remoteConfig.iceServers);

      const listed = await ctx.app.inject({
        method: 'GET',
        url: '/api/admin/remote/devices',
        headers: admin,
      });
      const devices = listed.json() as { id: string; psk?: string }[];
      expect(devices).toHaveLength(1);
      // The PSK is returned once at pairing time, never in listings.
      expect(devices[0]?.psk).toBeUndefined();

      const revoked = await ctx.app.inject({
        method: 'DELETE',
        url: `/api/admin/remote/devices/${body.device.id}`,
        headers: admin,
      });
      expect(revoked.statusCode).toBe(204);
      const afterRevoke = await ctx.app.inject({
        method: 'GET',
        url: '/api/admin/remote/devices',
        headers: admin,
      });
      expect(afterRevoke.json()).toEqual([]);

      const again = await ctx.app.inject({
        method: 'DELETE',
        url: `/api/admin/remote/devices/${body.device.id}`,
        headers: admin,
      });
      expect(again.statusCode).toBe(404);
    });
  });

  describe('with TURN keys that do not work (#147)', () => {
    beforeEach(async () => {
      ctx = await createTestApp(
        {
          remote: {
            ...remoteConfig,
            cloudflareTurn: { keyId: 'key-1', apiToken: 'wrong-token' },
          },
        },
        { turnFetch: async () => new Response('unauthorized', { status: 401 }) },
      );
      admin = await login('admin', true);
    });

    afterEach(async () => {
      await ctx.close();
    });

    it('shows the failing mint in the status as soon as an admin asks', async () => {
      const response = await ctx.app.inject({
        method: 'GET',
        url: '/api/admin/remote/status',
        headers: admin,
      });
      const { turn } = response.json() as {
        turn: { state: string; lastError: string | null; lastErrorAt: string | null };
      };
      expect(turn.state).toBe('failing');
      expect(turn.lastError).toBe('credential mint failed with status 401');
      expect(turn.lastErrorAt).not.toBeNull();
      expect(response.body).not.toContain('wrong-token');
    });
  });

  describe('without REMOTE_ENABLED', () => {
    beforeEach(async () => {
      ctx = await createTestApp();
      admin = await login('admin', true);
    });

    afterEach(async () => {
      await ctx.close();
    });

    it('reports disabled and refuses pairing', async () => {
      const status = await ctx.app.inject({
        method: 'GET',
        url: '/api/admin/remote/status',
        headers: admin,
      });
      expect((status.json() as { enabled: boolean }).enabled).toBe(false);
      expect((status.json() as { instanceId: string | null }).instanceId).toBeNull();

      const created = await ctx.app.inject({
        method: 'POST',
        url: '/api/admin/remote/devices',
        headers: admin,
        payload: { name: 'iPhone' },
      });
      expect(created.statusCode).toBe(409);
      expect((created.json() as { error: string }).error).toBe('remote_disabled');
    });
  });
});
