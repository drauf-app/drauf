import type { FastifyBaseLogger } from 'fastify';
import { type RemoteIdentity, signNonce } from './identity.js';

/**
 * Client for the signaling relay's protocol v1 (the drauf-signal service):
 * challenge → hello (Ed25519 signature over the nonce) → ok, then opaque
 * `msg` frames to and from anonymous client peers. The connection is
 * outbound-only and reconnects with backoff; signaling is needed only at
 * WebRTC session setup, so a relay outage never drops established channels.
 */

const SIGNAL_PROTOCOL_VERSION = 1;
const MAX_FRAME_CHARS = 8192;
const BACKOFF_MIN_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;

export type SignalClientState = 'stopped' | 'connecting' | 'registered' | 'waiting';

export interface SignalClientOptions {
  url: string;
  identity: RemoteIdentity;
  log: FastifyBaseLogger;
  /** An encrypted envelope arrived from a client peer. */
  onMessage: (from: string, payload: string) => void;
  /** A client peer disconnected from the relay. */
  onGone?: (peer: string) => void;
}

export class SignalClient {
  private readonly options: SignalClientOptions;
  private socket: WebSocket | undefined;
  private stateValue: SignalClientState = 'stopped';
  private attempts = 0;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private stopped = true;

  constructor(options: SignalClientOptions) {
    this.options = options;
  }

  get state(): SignalClientState {
    return this.stateValue;
  }

  start(): void {
    if (!this.stopped) {
      return;
    }
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.stateValue = 'stopped';
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
  }

  /** Sends an envelope to a client peer; silently dropped when unregistered. */
  send(to: string, payload: string): void {
    if (this.socket === undefined || this.stateValue !== 'registered') {
      return;
    }
    this.socket.send(JSON.stringify({ t: 'msg', to, payload }));
  }

  private connect(): void {
    this.stateValue = 'connecting';
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.options.url);
    } catch (error) {
      this.options.log.error({ err: error }, 'signaling relay URL rejected');
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.addEventListener('message', (event) => {
      if (this.socket !== socket) {
        return;
      }
      if (typeof event.data !== 'string' || event.data.length > MAX_FRAME_CHARS) {
        return;
      }
      this.handleFrame(event.data);
    });
    socket.addEventListener('close', () => {
      if (this.socket !== socket) {
        return;
      }
      this.socket = undefined;
      if (this.stateValue === 'registered') {
        this.options.log.warn('signaling relay connection lost');
      }
      this.scheduleReconnect();
    });
    socket.addEventListener('error', () => {
      // The matching close event drives the reconnect.
    });
  }

  private handleFrame(raw: string): void {
    let frame: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value !== 'object' || value === null) {
        return;
      }
      frame = value as Record<string, unknown>;
    } catch {
      return;
    }

    if (frame.t === 'challenge' && typeof frame.nonce === 'string') {
      if (frame.v !== SIGNAL_PROTOCOL_VERSION) {
        this.options.log.error(
          { relayVersion: frame.v },
          'signaling relay speaks an unsupported protocol version',
        );
        return;
      }
      const nonce = Buffer.from(frame.nonce, 'base64url');
      this.socket?.send(
        JSON.stringify({
          t: 'hello',
          v: SIGNAL_PROTOCOL_VERSION,
          role: 'home',
          instance: this.options.identity.instanceId,
          pubkey: this.options.identity.publicKeyRaw.toString('base64url'),
          sig: signNonce(this.options.identity, nonce).toString('base64url'),
        }),
      );
      return;
    }

    if (frame.t === 'ok') {
      this.stateValue = 'registered';
      this.attempts = 0;
      this.options.log.info(
        { instance: this.options.identity.instanceId },
        'registered at the signaling relay',
      );
      return;
    }

    if (frame.t === 'msg' && typeof frame.from === 'string' && typeof frame.payload === 'string') {
      this.options.onMessage(frame.from, frame.payload);
      return;
    }

    if (frame.t === 'gone' && typeof frame.peer === 'string') {
      this.options.onGone?.(frame.peer);
      return;
    }

    if (frame.t === 'err') {
      // 'replaced' means another process registered our instance id (e.g. a
      // second container with the same database); back off at full length so
      // the two do not fight over the slot every second.
      if (frame.code === 'replaced') {
        this.attempts = 10;
      }
      this.options.log.warn({ code: frame.code }, 'signaling relay reported an error');
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer !== undefined) {
      return;
    }
    this.stateValue = 'waiting';
    const base = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** this.attempts);
    const delay = base + Math.floor(Math.random() * 1_000);
    this.attempts = Math.min(this.attempts + 1, 10);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (!this.stopped) {
        this.connect();
      }
    }, delay);
  }
}
