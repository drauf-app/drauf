/**
 * Stream multiplexing over the single WebRTC data channel (#142), v1.
 *
 * Every channel message is one binary frame: 1 byte type, 4 bytes stream id
 * (big-endian), payload. Stream 0 is the control stream (JSON payloads);
 * streams > 0 each bridge to one loopback TCP connection to the server's own
 * port, carrying plain HTTP — the full REST + WebSocket API rides unchanged.
 * Only the client opens streams in v1.
 */

export const MUX_CTRL = 0x00;
export const MUX_OPEN = 0x01;
export const MUX_DATA = 0x02;
export const MUX_END = 0x03;
export const MUX_RESET = 0x04;

export type MuxFrameType =
  | typeof MUX_CTRL
  | typeof MUX_OPEN
  | typeof MUX_DATA
  | typeof MUX_END
  | typeof MUX_RESET;

const HEADER_BYTES = 5;
/** Per-frame payload cap, comfortably under common SCTP message limits. */
export const MUX_MAX_PAYLOAD = 16_384;

export interface MuxFrame {
  type: MuxFrameType;
  streamId: number;
  payload: Buffer;
}

export function encodeMuxFrame(type: MuxFrameType, streamId: number, payload?: Buffer): Buffer {
  const frame = Buffer.allocUnsafe(HEADER_BYTES + (payload?.length ?? 0));
  frame.writeUInt8(type, 0);
  frame.writeUInt32BE(streamId, 1);
  payload?.copy(frame, HEADER_BYTES);
  return frame;
}

export function decodeMuxFrame(data: Buffer): MuxFrame | undefined {
  if (data.length < HEADER_BYTES || data.length > HEADER_BYTES + MUX_MAX_PAYLOAD) {
    return undefined;
  }
  const type = data.readUInt8(0);
  if (type > MUX_RESET) {
    return undefined;
  }
  return {
    type: type as MuxFrameType,
    streamId: data.readUInt32BE(1),
    payload: data.subarray(HEADER_BYTES),
  };
}

/** Control messages on stream 0, JSON-encoded. */
export type ControlMessage =
  | { t: 'ping' }
  | { t: 'pong' }
  | { t: 'ice-request' }
  | { t: 'ice-config'; iceServers: unknown };
