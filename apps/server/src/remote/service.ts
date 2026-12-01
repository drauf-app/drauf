import { randomBytes } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { RTCPeerConnection } from 'werift';
import type { RemoteConfig } from '../config.js';
import type { Database } from '../db/index.js';
import { getRemoteDevice, touchRemoteDevice } from '../db/repositories.js';
import type { RemoteDevice } from '../db/schema/types.js';
import { ChannelBridge } from './bridge.js';
import { envelopeDeviceId, openEnvelope, sealEnvelope } from './crypto.js';
import { createIceProvider, type IceProvider, type TurnHealth } from './ice.js';
import { loadOrCreateIdentity, type RemoteIdentity } from './identity.js';
import {
  type PairingPayload,
  parseClientSignalMessage,
  REMOTE_PROTOCOL_VERSION,
  type ServerSignalMessage,
  SIGNAL_MAX_SKEW_MS,
} from './protocol.js';
import { SignalClient, type SignalClientState } from './signal-client.js';

/**
 * The home half of remote access (#142): registers at the signaling relay,
 * answers PSK-authenticated WebRTC offers from paired iOS devices, and
 * bridges each established data channel to the server's own loopback port.
 * Fully dormant unless REMOTE_ENABLED=true.
 */

export interface RemoteStatus {
  enabled: boolean;
  running: boolean;
  signal: SignalClientState;
  instanceId: string | null;
  connectedDevices: number;
  /** Whether TURN relaying works; without it, mobile networks often fail (#147). */
  turn: TurnHealth;
}

export interface RemoteService {
  /** Called once the HTTP server listens; the bridge targets this port. */
  start(localPort: number): Promise<void>;
  stop(): Promise<void>;
  status(): Promise<RemoteStatus>;
  /** Builds the QR payload for a device; undefined when remote is disabled. */
  pairingPayload(device: RemoteDevice): Promise<PairingPayload | undefined>;
  /** Closes the live session of a revoked device, if any. */
  disconnectDevice(deviceId: string): void;
  isConnected(deviceId: string): boolean;
  readonly enabled: boolean;
}

interface Session {
  pc: RTCPeerConnection;
  bridge: ChannelBridge | undefined;
}

const GATHERING_TIMEOUT_MS = 10_000;

/** Generates the per-device pre-shared key handed out in the pairing QR. */
export function generatePsk(): string {
  return randomBytes(32).toString('base64url');
}

export function createRemoteService(options: {
  config: RemoteConfig | undefined;
  database: Database;
  log: FastifyBaseLogger;
  turnFetch?: typeof fetch;
}): RemoteService {
  const { config, database } = options;
  const log = options.log.child({ module: 'remote' });
  const sessions = new Map<string, Session>();
  let identity: RemoteIdentity | undefined;
  let client: SignalClient | undefined;
  let localPort = 0;
  let running = false;
  const ice: IceProvider | undefined =
    config === undefined ? undefined : createIceProvider(config, log, options.turnFetch);

  async function ensureIdentity(): Promise<RemoteIdentity> {
    identity ??= await loadOrCreateIdentity(database);
    return identity;
  }

  function closeSession(deviceId: string): void {
    const session = sessions.get(deviceId);
    if (session === undefined) {
      return;
    }
    sessions.delete(deviceId);
    session.bridge?.close();
    session.pc.close().catch(() => {});
  }

  async function iceServers() {
    return ice === undefined ? [] : ice.servers();
  }

  async function waitForGathering(pc: RTCPeerConnection): Promise<void> {
    if (pc.iceGatheringState === 'complete') {
      return;
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, GATHERING_TIMEOUT_MS);
      pc.iceGatheringStateChange.subscribe((state) => {
        if (state === 'complete') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
  }

  function reply(peer: string, device: RemoteDevice, message: ServerSignalMessage): void {
    client?.send(
      peer,
      sealEnvelope(Buffer.from(device.psk, 'base64url'), device.id, 's2c', message),
    );
  }

  async function handleOffer(peer: string, device: RemoteDevice, sdp: string): Promise<void> {
    // One live connection per device: a new offer replaces the old session
    // (the phone changed networks or restarted the app).
    closeSession(device.id);
    const pc = new RTCPeerConnection({ iceServers: await iceServers() });
    const session: Session = { pc, bridge: undefined };
    sessions.set(device.id, session);

    pc.onDataChannel.subscribe((channel) => {
      session.bridge?.close();
      session.bridge = new ChannelBridge({
        channel,
        targetPort: localPort,
        log,
        iceServers,
      });
      log.info({ device: device.id }, 'remote data channel established');
    });
    pc.connectionStateChange.subscribe((state) => {
      if (state === 'failed' || state === 'closed') {
        if (sessions.get(device.id) === session) {
          sessions.delete(device.id);
        }
        session.bridge?.close();
      }
    });

    await pc.setRemoteDescription({ type: 'offer', sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    // Vanilla ICE: the answer carries the complete candidate set, so the
    // signaling exchange is two envelopes and the relay stays chatter-free.
    await waitForGathering(pc);
    const answer = pc.localDescription;
    if (answer === null) {
      closeSession(device.id);
      return;
    }
    reply(peer, device, { t: 'answer', sdp: answer.sdp });
    await touchRemoteDevice(database, device.id, new Date());
  }

  function onSignal(peer: string, payload: string): void {
    void (async () => {
      const deviceId = envelopeDeviceId(payload);
      if (deviceId === undefined) {
        return;
      }
      const device = await getRemoteDevice(database, deviceId);
      if (device === undefined) {
        // Unknown or revoked device: drop without a reply (no oracle).
        log.debug({ device: deviceId }, 'signaling envelope for unknown device');
        return;
      }
      const message = parseClientSignalMessage(
        openEnvelope(Buffer.from(device.psk, 'base64url'), device.id, 'c2s', payload),
      );
      if (message === undefined) {
        log.debug({ device: deviceId }, 'signaling envelope failed to open');
        return;
      }
      if (Math.abs(Date.now() - message.ts) > SIGNAL_MAX_SKEW_MS) {
        reply(peer, device, { t: 'error', code: 'stale' });
        return;
      }
      if (message.t === 'ice-request') {
        reply(peer, device, { t: 'ice-config', iceServers: await iceServers() });
        return;
      }
      await handleOffer(peer, device, message.sdp);
    })().catch((error) => {
      log.warn({ err: error }, 'signaling message handling failed');
    });
  }

  return {
    enabled: config !== undefined,

    async start(port: number): Promise<void> {
      if (config === undefined || running) {
        return;
      }
      running = true;
      localPort = port;
      const id = await ensureIdentity();
      client = new SignalClient({
        url: config.signalUrl,
        identity: id,
        log,
        onMessage: onSignal,
      });
      client.start();
      log.info({ instance: id.instanceId, signalUrl: config.signalUrl }, 'remote access starting');
    },

    async stop(): Promise<void> {
      running = false;
      client?.stop();
      client = undefined;
      for (const deviceId of [...sessions.keys()]) {
        closeSession(deviceId);
      }
    },

    async status(): Promise<RemoteStatus> {
      // Opening the admin card is when a misconfiguration should show up,
      // not only after the first phone fails on mobile data.
      await ice?.probe();
      return {
        enabled: config !== undefined,
        running,
        signal: client?.state ?? 'stopped',
        instanceId: config === undefined ? null : (await ensureIdentity()).instanceId,
        connectedDevices: sessions.size,
        turn: ice?.health() ?? {
          state: 'unconfigured',
          lastMintAt: null,
          lastError: null,
          lastErrorAt: null,
        },
      };
    },

    async pairingPayload(device: RemoteDevice): Promise<PairingPayload | undefined> {
      if (config === undefined) {
        return undefined;
      }
      return {
        v: REMOTE_PROTOCOL_VERSION,
        type: 'drauf-remote',
        instance: (await ensureIdentity()).instanceId,
        device: device.id,
        psk: device.psk,
        signalUrl: config.signalUrl,
        iceServers: config.iceServers,
      };
    },

    disconnectDevice(deviceId: string): void {
      closeSession(deviceId);
    },

    isConnected(deviceId: string): boolean {
      return sessions.get(deviceId)?.bridge !== undefined;
    },
  };
}
