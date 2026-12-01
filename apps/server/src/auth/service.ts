import type { Database } from '../db/index.js';
import {
  createRefreshToken,
  deleteRefreshToken,
  getRefreshTokenByHash,
  getUserById,
  getUserByUsername,
} from '../db/repositories.js';
import type { User } from '../db/schema/types.js';
import type { LoginThrottle } from './login-throttle.js';
import { verifyAgainstDummy, verifyPassword } from './passwords.js';
import {
  generateRefreshToken,
  hashRefreshToken,
  REFRESH_TOKEN_TTL_SECONDS,
  signAccessToken,
} from './tokens.js';

export { LOCK_DURATION_MS, MAX_FAILED_LOGINS } from './login-throttle.js';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export type LoginResult =
  | ({ ok: true; user: User } & TokenPair)
  | { ok: false; reason: 'invalid_credentials' | 'account_locked' };

export async function issueTokens(
  database: Database,
  secret: string,
  user: User,
  deviceName: string | null,
): Promise<TokenPair> {
  const accessToken = await signAccessToken(secret, { userId: user.id, isAdmin: user.isAdmin });
  const refreshToken = generateRefreshToken();
  await createRefreshToken(database, {
    userId: user.id,
    tokenHash: hashRefreshToken(refreshToken),
    deviceName,
    expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
  });
  return { accessToken, refreshToken };
}

/**
 * Local login. Failures lock out the (client IP, username) pair, never the
 * account itself (#140): see login-throttle.ts.
 */
export async function login(
  database: Database,
  secret: string,
  throttle: LoginThrottle,
  clientIp: string,
  input: { username: string; password: string; deviceName?: string },
): Promise<LoginResult> {
  if (throttle.isLocked(clientIp, input.username)) {
    return { ok: false, reason: 'account_locked' };
  }

  const user = await getUserByUsername(database, input.username);
  let valid = false;
  if (user === undefined || user.passwordHash === null) {
    // Same work as a real check, so timing does not reveal unknown users.
    await verifyAgainstDummy(input.password);
  } else {
    valid = await verifyPassword(user.passwordHash, input.password);
  }
  if (!valid || user === undefined) {
    const locked = throttle.recordFailure(clientIp, input.username);
    return { ok: false, reason: locked ? 'account_locked' : 'invalid_credentials' };
  }

  throttle.reset(clientIp, input.username);
  const tokens = await issueTokens(database, secret, user, input.deviceName ?? null);
  return { ok: true, user, ...tokens };
}

/** Rotates the refresh token: the presented token is revoked, a new pair is issued. */
export async function refresh(
  database: Database,
  secret: string,
  refreshTokenValue: string,
): Promise<TokenPair | undefined> {
  const row = await getRefreshTokenByHash(database, hashRefreshToken(refreshTokenValue));
  if (row === undefined) {
    return undefined;
  }
  await deleteRefreshToken(database, row.id);
  if (row.expiresAt <= new Date()) {
    return undefined;
  }
  const user = await getUserById(database, row.userId);
  if (user === undefined) {
    return undefined;
  }
  return issueTokens(database, secret, user, row.deviceName);
}

export async function logout(database: Database, refreshTokenValue: string): Promise<void> {
  const row = await getRefreshTokenByHash(database, hashRefreshToken(refreshTokenValue));
  if (row !== undefined) {
    await deleteRefreshToken(database, row.id);
  }
}
