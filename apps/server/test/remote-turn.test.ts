import type { FastifyBaseLogger } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RemoteConfig } from '../src/config.js';
import { createIceProvider } from '../src/remote/ice.js';

const STUN = { urls: ['stun:stun.example:3478'] };

const withTurn: RemoteConfig = {
  signalUrl: 'wss://relay.example/v1',
  iceServers: [STUN],
  cloudflareTurn: { keyId: 'key-1', apiToken: 'secret-token' },
};

const silentLog = { warn: () => {} } as unknown as FastifyBaseLogger;

function mintOk(): Response {
  return new Response(
    JSON.stringify({
      iceServers: { urls: ['turn:turn.example:3478'], username: 'u', credential: 'c' },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

describe('TURN credential health (#147)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports unconfigured without TURN keys and never fetches', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const ice = createIceProvider({ ...withTurn, cloudflareTurn: undefined }, silentLog, fetchImpl);
    await ice.probe();
    expect(await ice.servers()).toEqual([STUN]);
    expect(ice.health().state).toBe('unconfigured');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('starts unknown, and a probe turns it ok with TURN in the server list', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => mintOk());
    const ice = createIceProvider(withTurn, silentLog, fetchImpl);
    expect(ice.health()).toEqual({
      state: 'unknown',
      lastMintAt: null,
      lastError: null,
      lastErrorAt: null,
    });

    await ice.probe();
    expect(ice.health().state).toBe('ok');
    expect(ice.health().lastMintAt).not.toBeNull();
    // A healthy probe is not repeated; cached credentials serve peers.
    await ice.probe();
    expect(await ice.servers()).toEqual([
      STUN,
      { urls: ['turn:turn.example:3478'], username: 'u', credential: 'c' },
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reports a failing mint with its cause, never the token', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('no', { status: 401 }));
    const ice = createIceProvider(withTurn, silentLog, fetchImpl);

    // Connection attempts still get STUN instead of an error.
    expect(await ice.servers()).toEqual([STUN]);
    const health = ice.health();
    expect(health.state).toBe('failing');
    expect(health.lastError).toBe('credential mint failed with status 401');
    expect(health.lastErrorAt).not.toBeNull();
    expect(JSON.stringify(health)).not.toContain('secret-token');
  });

  it('re-checks a failure at most once a minute, then recovers', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T12:00:00Z') });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('no', { status: 403 }))
      .mockResolvedValueOnce(mintOk());
    const ice = createIceProvider(withTurn, silentLog, fetchImpl);

    await ice.probe();
    expect(ice.health().state).toBe('failing');
    vi.setSystemTime(new Date('2026-12-01T12:00:30Z'));
    await ice.probe();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date('2026-12-01T12:01:01Z'));
    await ice.probe();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(ice.health()).toMatchObject({ state: 'ok', lastError: null, lastErrorAt: null });
  });

  it('keeps stale credentials through an outage but reports failing', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T12:00:00Z') });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(mintOk())
      .mockRejectedValueOnce(new TypeError('fetch failed'));
    const ice = createIceProvider(withTurn, silentLog, fetchImpl);
    await ice.servers();

    // Past the refresh point (80% of the 24 h TTL) a new mint is due.
    vi.setSystemTime(new Date('2026-12-02T08:00:00Z'));
    const servers = await ice.servers();
    expect(servers).toHaveLength(2);
    expect(ice.health()).toMatchObject({ state: 'failing', lastError: 'fetch failed' });
  });
});
