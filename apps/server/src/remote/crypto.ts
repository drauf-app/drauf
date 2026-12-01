import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * PSK envelope for signaling payloads (#142): everything that touches the
 * relay is AES-256-GCM over a deflated JSON message. The relay and any tunnel
 * in front of it see ciphertext only; the DTLS fingerprint inside the SDP is
 * covered, so a compromised relay cannot man-in-the-middle a session.
 *
 * The deviceId travels in clear as the key selector; it is bound into the
 * AAD together with the direction, so an envelope can neither be re-targeted
 * at another device nor reflected back at its sender.
 */

export const ENVELOPE_VERSION = 1;

/** Direction of travel: client-to-server or server-to-client. */
export type Direction = 'c2s' | 's2c';

const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_ENVELOPE_CHARS = 6144;
const MAX_PLAINTEXT_BYTES = 128 * 1024;

function aad(deviceId: string, direction: Direction): Buffer {
  return Buffer.from(`drauf-remote/${ENVELOPE_VERSION}:${deviceId}:${direction}`, 'utf8');
}

export function sealEnvelope(
  psk: Buffer,
  deviceId: string,
  direction: Direction,
  message: unknown,
): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', psk, iv);
  cipher.setAAD(aad(deviceId, direction));
  const plain = deflateRawSync(Buffer.from(JSON.stringify(message), 'utf8'));
  const sealed = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return JSON.stringify({
    v: ENVELOPE_VERSION,
    d: deviceId,
    n: iv.toString('base64url'),
    c: sealed.toString('base64url'),
  });
}

/** Reads the key selector without touching the ciphertext. */
export function envelopeDeviceId(payload: string): string | undefined {
  if (payload.length > MAX_ENVELOPE_CHARS) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const envelope = value as Record<string, unknown>;
  if (envelope.v !== ENVELOPE_VERSION || typeof envelope.d !== 'string') {
    return undefined;
  }
  return envelope.d;
}

/**
 * Returns the decrypted message, or undefined on any failure (wrong key,
 * tampering, wrong device or direction, malformed data) — never throws.
 */
export function openEnvelope(
  psk: Buffer,
  deviceId: string,
  direction: Direction,
  payload: string,
): unknown {
  if (payload.length > MAX_ENVELOPE_CHARS) {
    return undefined;
  }
  let envelope: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(payload);
    if (typeof value !== 'object' || value === null) {
      return undefined;
    }
    envelope = value as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (
    envelope.v !== ENVELOPE_VERSION ||
    envelope.d !== deviceId ||
    typeof envelope.n !== 'string' ||
    typeof envelope.c !== 'string'
  ) {
    return undefined;
  }
  try {
    const iv = Buffer.from(envelope.n, 'base64url');
    const sealed = Buffer.from(envelope.c, 'base64url');
    if (iv.length !== IV_BYTES || sealed.length < TAG_BYTES) {
      return undefined;
    }
    const decipher = createDecipheriv('aes-256-gcm', psk, iv);
    decipher.setAAD(aad(deviceId, direction));
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    const plain = Buffer.concat([
      decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)),
      decipher.final(),
    ]);
    const inflated = inflateRawSync(plain, { maxOutputLength: MAX_PLAINTEXT_BYTES });
    return JSON.parse(inflated.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}
