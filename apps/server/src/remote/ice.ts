import type { FastifyBaseLogger } from 'fastify';
import type { IceServer, RemoteConfig } from '../config.js';

/**
 * Resolves the ICE server list handed to peers (#142). The static list from
 * the configuration is always included; when Cloudflare TURN is configured,
 * short-lived credentials are minted on demand and cached until shortly
 * before they expire. A failed mint degrades to the static list (STUN-only)
 * instead of failing the connection attempt; the outcome is remembered so
 * the admin status can show why mobile connections fail (#147).
 */

const TURN_TTL_SECONDS = 86_400;
/** Re-mint once 80% of the TTL has passed. */
const TURN_REFRESH_MS = TURN_TTL_SECONDS * 1_000 * 0.8;
const MINT_TIMEOUT_MS = 10_000;
/** The admin status re-checks a failing mint at most this often. */
const PROBE_RETRY_MS = 60_000;
const MAX_ERROR_LENGTH = 200;

/**
 * - unconfigured: no TURN keys set, STUN only by design
 * - unknown: keys set, no mint attempted yet
 * - ok: the last mint succeeded
 * - failing: the last mint failed; peers fall back to STUN (or stale credentials)
 */
export type TurnState = 'unconfigured' | 'unknown' | 'ok' | 'failing';

export interface TurnHealth {
  state: TurnState;
  /** ISO time of the last successful mint. */
  lastMintAt: string | null;
  /** Why the last mint failed; null unless failing. Never contains credentials. */
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface IceProvider {
  /** The ICE servers for one connection attempt. */
  servers(): Promise<IceServer[]>;
  health(): TurnHealth;
  /**
   * Mints now when that would tell the admin something new: no attempt yet,
   * or a failure older than a minute. Otherwise a no-op, so opening the
   * settings page never hammers the credential API.
   */
  probe(): Promise<void>;
}

interface MintedCredentials {
  server: IceServer;
  mintedAt: number;
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > MAX_ERROR_LENGTH ? `${message.slice(0, MAX_ERROR_LENGTH)}…` : message;
}

export function createIceProvider(
  config: RemoteConfig,
  log: FastifyBaseLogger,
  fetchImpl: typeof fetch = fetch,
): IceProvider {
  const configured = config.cloudflareTurn;
  if (configured === undefined) {
    return {
      servers: async () => config.iceServers,
      health: () => ({
        state: 'unconfigured',
        lastMintAt: null,
        lastError: null,
        lastErrorAt: null,
      }),
      probe: async () => {},
    };
  }

  const turn = configured;
  let cached: MintedCredentials | undefined;
  let failure: { message: string; at: number } | undefined;
  let attempted = false;

  async function mint(): Promise<void> {
    attempted = true;
    try {
      const response = await fetchImpl(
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
      failure = undefined;
    } catch (error) {
      log.warn({ err: error }, 'TURN credential mint failed; continuing with static ICE servers');
      failure = { message: describeError(error), at: Date.now() };
    }
  }

  function withTurn(): IceServer[] {
    // Keep stale credentials if present: they may still outlive the outage.
    return cached === undefined ? config.iceServers : [...config.iceServers, cached.server];
  }

  return {
    async servers() {
      if (cached === undefined || Date.now() - cached.mintedAt >= TURN_REFRESH_MS) {
        await mint();
      }
      return withTurn();
    },

    health() {
      return {
        state: failure !== undefined ? 'failing' : attempted ? 'ok' : 'unknown',
        lastMintAt: cached === undefined ? null : new Date(cached.mintedAt).toISOString(),
        lastError: failure?.message ?? null,
        lastErrorAt: failure === undefined ? null : new Date(failure.at).toISOString(),
      };
    },

    async probe() {
      if (!attempted || (failure !== undefined && Date.now() - failure.at >= PROBE_RETRY_MS)) {
        await mint();
      }
    },
  };
}
