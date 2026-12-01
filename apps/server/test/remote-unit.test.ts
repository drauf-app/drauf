import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { connectDatabase, runMigrations } from '../src/db/index.js';
import { envelopeDeviceId, openEnvelope, sealEnvelope } from '../src/remote/crypto.js';
import { instanceIdFromPublicKey, loadOrCreateIdentity } from '../src/remote/identity.js';
import {
  decodeMuxFrame,
  encodeMuxFrame,
  MUX_DATA,
  MUX_MAX_PAYLOAD,
  MUX_OPEN,
} from '../src/remote/mux.js';

describe('remote PSK envelope (#142)', () => {
  const psk = randomBytes(32);
  const device = 'device-1';

  it('round-trips a message and exposes the key selector', () => {
    const payload = sealEnvelope(psk, device, 'c2s', { t: 'offer', sdp: 'v=0', ts: 1 });
    expect(envelopeDeviceId(payload)).toBe(device);
    expect(openEnvelope(psk, device, 'c2s', payload)).toEqual({ t: 'offer', sdp: 'v=0', ts: 1 });
  });

  it('compresses large SDP well under the relay payload limit', () => {
    const sdp = `v=0\r\n${'a=candidate:0 1 UDP 2122252543 192.0.2.1 50000 typ host\r\n'.repeat(40)}`;
    const payload = sealEnvelope(psk, device, 'c2s', { t: 'offer', sdp, ts: Date.now() });
    expect(payload.length).toBeLessThan(6144);
  });

  it('rejects the wrong direction, device, key and tampering', () => {
    const payload = sealEnvelope(psk, device, 'c2s', { t: 'ice-request', ts: 1 });
    expect(openEnvelope(psk, device, 's2c', payload)).toBeUndefined();
    expect(openEnvelope(psk, 'device-2', 'c2s', payload)).toBeUndefined();
    expect(openEnvelope(randomBytes(32), device, 'c2s', payload)).toBeUndefined();
    const parsed = JSON.parse(payload) as { c: string };
    const flipped = Buffer.from(parsed.c, 'base64url');
    const lastByte = flipped[flipped.length - 1] as number;
    flipped[flipped.length - 1] = lastByte ^ 0xff;
    const tampered = JSON.stringify({ ...parsed, c: flipped.toString('base64url') });
    expect(openEnvelope(psk, device, 'c2s', tampered)).toBeUndefined();
    expect(openEnvelope(psk, device, 'c2s', 'not json')).toBeUndefined();
  });
});

describe('remote mux framing (#142)', () => {
  it('round-trips frames', () => {
    const payload = randomBytes(100);
    const frame = decodeMuxFrame(encodeMuxFrame(MUX_DATA, 7, payload));
    expect(frame).toBeDefined();
    expect(frame?.type).toBe(MUX_DATA);
    expect(frame?.streamId).toBe(7);
    expect(frame?.payload.equals(payload)).toBe(true);
    const open = decodeMuxFrame(encodeMuxFrame(MUX_OPEN, 1));
    expect(open?.payload.length).toBe(0);
  });

  it('rejects truncated, oversized and unknown frames', () => {
    expect(decodeMuxFrame(Buffer.from([1, 0, 0]))).toBeUndefined();
    expect(
      decodeMuxFrame(encodeMuxFrame(MUX_DATA, 1, randomBytes(8)).subarray(0, 4)),
    ).toBeUndefined();
    expect(decodeMuxFrame(Buffer.alloc(5 + MUX_MAX_PAYLOAD + 1))).toBeUndefined();
    const unknownType = Buffer.alloc(6);
    unknownType.writeUInt8(0x09, 0);
    expect(decodeMuxFrame(unknownType)).toBeUndefined();
  });
});

describe('remote identity (#142)', () => {
  it('derives the relay instance id scheme and persists across loads', async () => {
    const database = connectDatabase({ dialect: 'sqlite', file: ':memory:' });
    await runMigrations(database);
    const first = await loadOrCreateIdentity(database);
    const second = await loadOrCreateIdentity(database);
    expect(second.instanceId).toBe(first.instanceId);
    expect(second.publicKeyRaw.equals(first.publicKeyRaw)).toBe(true);
    // Must match the relay's derivation exactly: base64url(sha256(raw))[0..22).
    const expected = createHash('sha256')
      .update(first.publicKeyRaw)
      .digest('base64url')
      .slice(0, 22);
    expect(first.instanceId).toBe(expected);
    expect(instanceIdFromPublicKey(first.publicKeyRaw)).toBe(expected);
    await database.close();
  });
});
