import type { IceServer } from '../config.js';

/**
 * Remote-access wire contract v1 (#142), shared with the iOS app and spelled
 * out in docs/remote.md. Changing any shape here requires bumping
 * REMOTE_PROTOCOL_VERSION and coordinating a client release.
 */
export const REMOTE_PROTOCOL_VERSION = 1;

/** Contents of the pairing QR code rendered in the admin settings. */
export interface PairingPayload {
  v: number;
  type: 'drauf-remote';
  /** The instance id registered at the signaling relay (22 chars base64url). */
  instance: string;
  /** The paired device's id; sent in clear as the envelope key selector. */
  device: string;
  /** Per-device pre-shared key, base64url, 32 bytes. */
  psk: string;
  /** WebSocket URL of the signaling relay, e.g. wss://relay.example/v1. */
  signalUrl: string;
  /** Static ICE servers; short-lived TURN credentials come via ice-request. */
  iceServers: IceServer[];
}

/**
 * Signaling messages, exchanged as PSK-encrypted envelopes through the relay.
 * `ts` (Unix ms) guards client-sent messages against replay of old captures.
 */
export type ClientSignalMessage =
  | { t: 'ice-request'; ts: number }
  | { t: 'offer'; sdp: string; ts: number };

export type ServerSignalMessage =
  | { t: 'ice-config'; iceServers: IceServer[] }
  | { t: 'answer'; sdp: string }
  | { t: 'error'; code: 'stale' | 'busy' | 'bad_message' };

/** Maximum accepted clock skew for client signaling timestamps. */
export const SIGNAL_MAX_SKEW_MS = 5 * 60_000;

export function parseClientSignalMessage(value: unknown): ClientSignalMessage | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const message = value as Record<string, unknown>;
  if (typeof message.ts !== 'number' || !Number.isFinite(message.ts)) {
    return undefined;
  }
  if (message.t === 'ice-request') {
    return { t: 'ice-request', ts: message.ts };
  }
  if (message.t === 'offer' && typeof message.sdp === 'string' && message.sdp.length <= 65536) {
    return { t: 'offer', sdp: message.sdp, ts: message.ts };
  }
  return undefined;
}
