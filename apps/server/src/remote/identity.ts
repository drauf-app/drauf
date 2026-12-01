import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  type KeyObject,
  sign,
} from 'node:crypto';
import type { Database } from '../db/index.js';
import { createRemoteInstance, getRemoteInstance } from '../db/repositories.js';

/**
 * The instance's Ed25519 identity (#142). The signaling relay derives the
 * instance id from the public key and verifies a signature over its
 * connection nonce, so nobody can squat or take over the id.
 */
export interface RemoteIdentity {
  /** base64url(sha256(raw public key)) truncated to 22 chars — the relay's id. */
  instanceId: string;
  /** Raw 32-byte public key, as the hello frame carries it. */
  publicKeyRaw: Buffer;
  privateKey: KeyObject;
}

/** DER prefix of an Ed25519 SubjectPublicKeyInfo; the raw key is the suffix. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const INSTANCE_ID_LENGTH = 22;

export function instanceIdFromPublicKey(publicKeyRaw: Buffer): string {
  return createHash('sha256').update(publicKeyRaw).digest('base64url').slice(0, INSTANCE_ID_LENGTH);
}

function identityFromDer(publicKeySpki: Buffer, privateKeyPkcs8: Buffer): RemoteIdentity {
  if (
    publicKeySpki.length !== ED25519_SPKI_PREFIX.length + 32 ||
    !publicKeySpki.subarray(0, ED25519_SPKI_PREFIX.length).equals(ED25519_SPKI_PREFIX)
  ) {
    throw new Error('stored remote public key is not an Ed25519 SPKI');
  }
  const publicKeyRaw = publicKeySpki.subarray(ED25519_SPKI_PREFIX.length);
  return {
    instanceId: instanceIdFromPublicKey(publicKeyRaw),
    publicKeyRaw,
    privateKey: createPrivateKey({ key: privateKeyPkcs8, format: 'der', type: 'pkcs8' }),
  };
}

/** Loads the persisted identity, generating and storing one on first use. */
export async function loadOrCreateIdentity(database: Database): Promise<RemoteIdentity> {
  const existing = await getRemoteInstance(database);
  if (existing !== undefined) {
    return identityFromDer(
      Buffer.from(existing.publicKey, 'base64'),
      Buffer.from(existing.privateKey, 'base64'),
    );
  }
  const pair = generateKeyPairSync('ed25519');
  const publicKeySpki = pair.publicKey.export({ format: 'der', type: 'spki' });
  const privateKeyPkcs8 = pair.privateKey.export({ format: 'der', type: 'pkcs8' });
  await createRemoteInstance(database, {
    publicKey: publicKeySpki.toString('base64'),
    privateKey: privateKeyPkcs8.toString('base64'),
  });
  return identityFromDer(publicKeySpki, privateKeyPkcs8);
}

/** Signs the relay's connection nonce for the home hello. */
export function signNonce(identity: RemoteIdentity, nonce: Buffer): Buffer {
  return sign(null, nonce, identity.privateKey);
}
