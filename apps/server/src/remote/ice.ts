import type { FastifyBaseLogger } from 'fastify';
import type { IceServer, RemoteConfig } from '../config.js';

/**
 * Resolves the ICE server list handed to peers (#142). The static list from
 * the configuration is always included; when Cloudflare TURN is configured,
 * short-lived credentials are minted on demand and cached until shortly
 * before they expire. A failed mint degrades to the static list (STUN-only)
 * instead of failing the connection attempt.
 */

const TURN_TTL_SECONDS = 86_400;
/** Re-mint once 80% of the TTL has passed. */
const TURN_REFRESH_MS = TURN_TTL_SECONDS * 1_000 * 0.8;
const MINT_TIMEOUT_MS = 10_000;

export type IceProvider = () => Promise<IceServer[]>;

interface MintedCredentials {
  server: IceServer;
  mintedAt: number;
}

export function createIceProvider(config: RemoteConfig, log: FastifyBaseLogger): IceProvider {
  const turn = config.cloudflareTurn;
  if (turn === undefined) {
    return async () => config.iceServers;
  }

  let cached: MintedCredentials | undefined;
  return async () => {
    if (cached !== undefined && Date.now() - cached.mintedAt < TURN_REFRESH_MS) {
      return [...config.iceServers, cached.server];
    }
    try {
      const response = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${turn.keyId}/credentials/generate`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${turn.apiToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ ttl: TURN_TTL_SECONDS }),
          signal: AbortSignal.timeout(MINT_TIMEOUT_MS),
        },
      );
      if (!response.ok) {
        throw new Error(`credential mint failed with status ${response.status}`);
      }
      const body = (await response.json()) as {
        iceServers?: { urls?: string[] | string; username?: string; credential?: string };
      };
      const minted = body.iceServers;
      const urls =
        minted?.urls === undefined
          ? undefined
          : Array.isArray(minted.urls)
            ? minted.urls
            : [minted.urls];
      if (
        urls === undefined ||
        typeof minted?.username !== 'string' ||
        typeof minted.credential !== 'string'
      ) {
        throw new Error('credential mint returned an unexpected shape');
      }
      cached = {
        server: { urls, username: minted.username, credential: minted.credential },
        mintedAt: Date.now(),
      };
      return [...config.iceServers, cached.server];
    } catch (error) {
      log.warn({ err: error }, 'TURN credential mint failed; continuing with static ICE servers');
      // Keep stale credentials if present: they may still outlive the outage.
      return cached === undefined ? config.iceServers : [...config.iceServers, cached.server];
    }
  };
}
