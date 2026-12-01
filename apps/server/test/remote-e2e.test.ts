import { createHash, createPublicKey, verify as cryptoVerify, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RTCPeerConnection } from 'werift';
import { WebSocket, WebSocketServer } from 'ws';
import { openEnvelope, sealEnvelope } from '../src/remote/crypto.js';
import {
  decodeMuxFrame,
  encodeMuxFrame,
  MUX_CTRL,
  MUX_DATA,
  MUX_END,
  MUX_OPEN,
} from '../src/remote/mux.js';
import { createLocalUser } from '../src/users/service.js';
import { createTestApp, type TestApp } from './helpers.js';

/**
 * Full in-process end-to-end for #142: the drauf server registers at a relay
 * speaking the signaling protocol v1, a simulated iOS client pairs via the
 * admin API, exchanges PSK-encrypted offer/answer envelopes, opens a WebRTC
 * data channel (werift on both ends) and runs a real HTTP request through
 * the mux bridge against the server's own API.
 */

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

interface MockRelay {
  url: string;
  close(): Promise<void>;
}

/** Minimal relay implementing the signaling protocol v1 contract. */
function startMockRelay(): Promise<MockRelay> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  let home: WebSocket | undefined;
  const clients = new Map<string, WebSocket>();

  wss.on('connection', (socket) => {
    const nonce = randomBytes(32);
    socket.send(JSON.stringify({ t: 'challenge', v: 1, nonce: nonce.toString('base64url') }));
    socket.on('message', (raw) => {
      const frame = JSON.parse(raw.toString()) as Record<string, unknown>;
      if (frame.t === 'hello' && frame.role === 'home') {
        // Enforce the real relay's checks: id derived from the key, signed nonce.
        const pubkey = Buffer.from(frame.pubkey as string, 'base64url');
        const derived = createHash('sha256').update(pubkey).digest('base64url').slice(0, 22);
        const key = createPublicKey({
          key: Buffer.concat([ED25519_SPKI_PREFIX, pubkey]),
          format: 'der',
          type: 'spki',
        });
        const signatureOk = cryptoVerify(
          null,
          nonce,
          key,
          Buffer.from(frame.sig as string, 'base64url'),
        );
        if (frame.instance !== derived || !signatureOk) {
          socket.send(JSON.stringify({ t: 'err', code: 'bad_hello' }));
          socket.close();
          return;
        }
        home = socket;
        socket.send(JSON.stringify({ t: 'ok', peer: 'home' }));
        return;
      }
      if (frame.t === 'hello' && frame.role === 'client') {
        const peer = randomBytes(6).toString('base64url');
        clients.set(peer, socket);
        (socket as WebSocket & { peerId?: string }).peerId = peer;
        socket.send(JSON.stringify({ t: 'ok', peer }));
        return;
      }
      if (frame.t === 'msg') {
        const peerId = (socket as WebSocket & { peerId?: string }).peerId;
        if (peerId !== undefined) {
          home?.send(JSON.stringify({ t: 'msg', from: peerId, payload: frame.payload }));
        } else if (typeof frame.to === 'string') {
          clients
            .get(frame.to)
            ?.send(JSON.stringify({ t: 'msg', from: 'home', payload: frame.payload }));
        }
      }
    });
  });

  return new Promise((resolve) => {
    wss.on('listening', () => {
      const { port } = wss.address() as AddressInfo;
      resolve({
        url: `ws://127.0.0.1:${port}/v1`,
        close: () =>
          new Promise<void>((done) => {
            for (const client of wss.clients) {
              client.terminate();
            }
            wss.close(() => done());
          }),
      });
    });
  });
}

async function waitFor<T>(
  probe: () => T | undefined,
  what: string,
  timeoutMs = 15_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = probe();
    if (value !== undefined) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

const PASSWORD = 'correct-horse-battery';

describe('remote access end-to-end (#142)', () => {
  let relay: MockRelay;
  let ctx: TestApp;
  let admin: { authorization: string };

  beforeEach(async () => {
    relay = await startMockRelay();
    ctx = await createTestApp({
      remote: { signalUrl: relay.url, iceServers: [], cloudflareTurn: undefined },
    });
    await ctx.app.listen({ host: '127.0.0.1', port: 0 });
    await createLocalUser(ctx.database, {
      username: 'admin',
      password: PASSWORD,
      displayName: 'admin',
      isAdmin: true,
    });
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: PASSWORD },
    });
    admin = { authorization: `Bearer ${(login.json() as { accessToken: string }).accessToken}` };
  });

  afterEach(async () => {
    await ctx.close();
    await relay.close();
  });

  it('pairs a device and serves the API through the data channel', {
    timeout: 40_000,
  }, async () => {
    // The server's signaling client registers at the relay (status flips).
    const registered = async () => {
      const response = await ctx.app.inject({
        method: 'GET',
        url: '/api/admin/remote/status',
        headers: admin,
      });
      return (response.json() as { signal: string }).signal === 'registered';
    };
    const deadline = Date.now() + 15_000;
    while (!(await registered())) {
      if (Date.now() > deadline) {
        throw new Error('server never registered at the relay');
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    // Pair a device through the admin API.
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/remote/devices',
      headers: admin,
      payload: { name: 'test iPhone' },
    });
    expect(created.statusCode).toBe(201);
    const { device, pairing } = created.json() as {
      device: { id: string };
      pairing: { device: string; psk: string; signalUrl: string };
    };
    const psk = Buffer.from(pairing.psk, 'base64url');

    // The simulated iOS client connects to the relay anonymously.
    const client = new WebSocket(pairing.signalUrl);
    const fromHome: unknown[] = [];
    let clientReady = false;
    client.on('message', (raw) => {
      const frame = JSON.parse(raw.toString()) as Record<string, unknown>;
      if (frame.t === 'challenge') {
        client.send(JSON.stringify({ t: 'hello', v: 1, role: 'client', instance: 'x'.repeat(22) }));
      } else if (frame.t === 'ok') {
        clientReady = true;
      } else if (frame.t === 'msg' && typeof frame.payload === 'string') {
        fromHome.push(openEnvelope(psk, pairing.device, 's2c', frame.payload));
      }
    });
    await waitFor(() => (clientReady ? true : undefined), 'client relay registration');

    const sendToHome = (message: unknown) =>
      client.send(
        JSON.stringify({
          t: 'msg',
          payload: sealEnvelope(psk, pairing.device, 'c2s', message),
        }),
      );

    // ICE config can be requested before offering (fresh TURN credentials).
    sendToHome({ t: 'ice-request', ts: Date.now() });
    const iceConfig = await waitFor(
      () => fromHome.find((m) => (m as { t?: string }).t === 'ice-config'),
      'ice-config reply',
    );
    expect((iceConfig as { iceServers: unknown }).iceServers).toEqual([]);

    // WebRTC offer/answer through encrypted envelopes; vanilla ICE.
    const pc = new RTCPeerConnection({});
    const channel = pc.createDataChannel('drauf');
    const received: Buffer[] = [];
    channel.onMessage.subscribe((data) => {
      if (Buffer.isBuffer(data)) {
        received.push(data);
      }
    });
    await pc.setLocalDescription(await pc.createOffer());
    await waitFor(
      () => (pc.iceGatheringState === 'complete' ? true : undefined),
      'client ICE gathering',
    );
    const offer = pc.localDescription;
    if (offer === null) {
      throw new Error('no local offer');
    }
    sendToHome({ t: 'offer', sdp: offer.sdp, ts: Date.now() });
    const answer = await waitFor(
      () => fromHome.find((m) => (m as { t?: string }).t === 'answer'),
      'answer envelope',
    );
    await pc.setRemoteDescription({ type: 'answer', sdp: (answer as { sdp: string }).sdp });
    await waitFor(() => (channel.readyState === 'open' ? true : undefined), 'data channel open');

    // A real HTTP request through the mux bridge against the server itself.
    channel.send(encodeMuxFrame(MUX_OPEN, 1));
    channel.send(
      encodeMuxFrame(
        MUX_DATA,
        1,
        Buffer.from('GET /healthz HTTP/1.1\r\nHost: drauf\r\nConnection: close\r\n\r\n', 'utf8'),
      ),
    );
    await waitFor(() => {
      const frames = received.map((data) => decodeMuxFrame(data));
      return frames.some((frame) => frame?.type === MUX_END && frame.streamId === 1)
        ? true
        : undefined;
    }, 'bridged HTTP response');
    const body = Buffer.concat(
      received
        .map((data) => decodeMuxFrame(data))
        .filter((frame) => frame?.type === MUX_DATA && frame.streamId === 1)
        .map((frame) => (frame as { payload: Buffer }).payload),
    ).toString('utf8');
    expect(body).toContain('200 OK');
    expect(body).toContain('"status":"ok"');

    // Control stream: ping/pong.
    channel.send(encodeMuxFrame(MUX_CTRL, 0, Buffer.from('{"t":"ping"}', 'utf8')));
    await waitFor(() => {
      const pong = received
        .map((data) => decodeMuxFrame(data))
        .find(
          (frame) => frame?.type === MUX_CTRL && frame.payload.toString('utf8').includes('"pong"'),
        );
      return pong === undefined ? undefined : true;
    }, 'pong');

    // The device now shows as connected; revoking cuts the session.
    const listed = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/remote/devices',
      headers: admin,
    });
    expect((listed.json() as { connected: boolean }[])[0]?.connected).toBe(true);

    const revoked = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/admin/remote/devices/${device.id}`,
      headers: admin,
    });
    expect(revoked.statusCode).toBe(204);

    await pc.close();
    client.close();
  });
});
