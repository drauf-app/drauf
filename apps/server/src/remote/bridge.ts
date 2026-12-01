import { connect, type Socket } from 'node:net';
import type { FastifyBaseLogger } from 'fastify';
import type { RTCDataChannel } from 'werift';
import type { IceServer } from '../config.js';
import {
  type ControlMessage,
  decodeMuxFrame,
  encodeMuxFrame,
  MUX_CTRL,
  MUX_DATA,
  MUX_END,
  MUX_MAX_PAYLOAD,
  MUX_OPEN,
  MUX_RESET,
} from './mux.js';

/**
 * Bridges one WebRTC data channel to loopback TCP connections against the
 * server's own port (#142). Each mux stream is one TCP connection; the client
 * speaks plain HTTP into it, so REST and WebSocket work unchanged and auth
 * stays bearer tokens. DTLS already encrypts the channel end-to-end.
 *
 * Backpressure: when the channel's send buffer exceeds the high-water mark,
 * all bridged sockets are paused until the buffered amount drains below the
 * low-water mark (werift's W3C bufferedAmountLow). Loopback writes towards
 * the server need no mirror image: the target is the local process.
 */

const HIGH_WATER_BYTES = 1 << 20;
const LOW_WATER_BYTES = 1 << 18;
const MAX_STREAMS = 64;

export class ChannelBridge {
  private readonly streams = new Map<number, Socket>();
  private readonly channel: RTCDataChannel;
  private readonly targetPort: number;
  private readonly log: FastifyBaseLogger;
  private readonly iceServers: () => Promise<IceServer[]>;
  private paused = false;
  private closed = false;

  constructor(options: {
    channel: RTCDataChannel;
    targetPort: number;
    log: FastifyBaseLogger;
    /** Serves ice-config requests over the established channel (TURN refresh). */
    iceServers: () => Promise<IceServer[]>;
  }) {
    this.channel = options.channel;
    this.targetPort = options.targetPort;
    this.log = options.log;
    this.iceServers = options.iceServers;

    this.channel.bufferedAmountLowThreshold = LOW_WATER_BYTES;
    this.channel.bufferedAmountLow.subscribe(() => this.resume());
    this.channel.onMessage.subscribe((data) => {
      if (Buffer.isBuffer(data)) {
        this.handleFrame(data);
      }
    });
    this.channel.stateChanged.subscribe((state) => {
      if (state === 'closed') {
        this.close();
      }
    });
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const socket of this.streams.values()) {
      socket.destroy();
    }
    this.streams.clear();
  }

  pushIceConfig(iceServers: IceServer[]): void {
    this.sendControl({ t: 'ice-config', iceServers });
  }

  private sendControl(message: ControlMessage): void {
    if (this.channel.readyState !== 'open') {
      return;
    }
    this.channel.send(encodeMuxFrame(MUX_CTRL, 0, Buffer.from(JSON.stringify(message), 'utf8')));
  }

  private handleFrame(data: Buffer): void {
    const frame = decodeMuxFrame(data);
    if (frame === undefined || this.closed) {
      return;
    }
    if (frame.type === MUX_CTRL && frame.streamId === 0) {
      this.handleControl(frame.payload);
      return;
    }
    if (frame.streamId === 0) {
      return;
    }
    switch (frame.type) {
      case MUX_OPEN:
        this.openStream(frame.streamId);
        return;
      case MUX_DATA:
        this.streams.get(frame.streamId)?.write(frame.payload);
        return;
      case MUX_END:
        this.streams.get(frame.streamId)?.end();
        return;
      case MUX_RESET: {
        const socket = this.streams.get(frame.streamId);
        this.streams.delete(frame.streamId);
        socket?.destroy();
        return;
      }
      default:
        return;
    }
  }

  private handleControl(payload: Buffer): void {
    let message: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(payload.toString('utf8'));
      if (typeof value !== 'object' || value === null) {
        return;
      }
      message = value as Record<string, unknown>;
    } catch {
      return;
    }
    if (message.t === 'ping') {
      this.sendControl({ t: 'pong' });
      return;
    }
    if (message.t === 'ice-request') {
      void this.iceServers().then((servers) => this.pushIceConfig(servers));
    }
  }

  private openStream(streamId: number): void {
    if (this.streams.has(streamId) || this.streams.size >= MAX_STREAMS) {
      this.send(MUX_RESET, streamId);
      return;
    }
    const socket = connect({ host: '127.0.0.1', port: this.targetPort });
    this.streams.set(streamId, socket);

    socket.on('data', (chunk: Buffer) => {
      for (let offset = 0; offset < chunk.length; offset += MUX_MAX_PAYLOAD) {
        this.send(MUX_DATA, streamId, chunk.subarray(offset, offset + MUX_MAX_PAYLOAD));
      }
      if (!this.paused && this.channel.bufferedAmount > HIGH_WATER_BYTES) {
        this.paused = true;
        for (const open of this.streams.values()) {
          open.pause();
        }
      }
    });
    socket.on('end', () => {
      this.send(MUX_END, streamId);
    });
    socket.on('error', () => {
      // 'close' follows and handles the teardown.
    });
    socket.on('close', () => {
      if (this.streams.delete(streamId)) {
        this.send(MUX_RESET, streamId);
      }
    });
  }

  private send(
    type: typeof MUX_DATA | typeof MUX_END | typeof MUX_RESET,
    streamId: number,
    payload?: Buffer,
  ): void {
    if (this.closed || this.channel.readyState !== 'open') {
      return;
    }
    try {
      this.channel.send(encodeMuxFrame(type, streamId, payload));
    } catch (error) {
      this.log.debug({ err: error }, 'data channel send failed');
    }
  }

  private resume(): void {
    if (!this.paused) {
      return;
    }
    this.paused = false;
    for (const socket of this.streams.values()) {
      socket.resume();
    }
  }
}
