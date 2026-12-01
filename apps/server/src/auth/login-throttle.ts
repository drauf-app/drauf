/**
 * Failed-login lockout per (client IP, username) (#140). A per-account
 * counter turns into a denial of service once the server is reachable from
 * the internet: anyone who knows a username could keep that account locked
 * with five junk requests every 15 minutes. Scoped to the client, an
 * attacker only locks out their own attempts, while the per-IP rate limit
 * on the login route stays the global brake. Needs TRUST_PROXY behind a
 * proxy, or every client shares the proxy's address.
 *
 * Kept in memory: a single instance serves each installation, and a restart
 * clearing the counters is harmless. Unknown usernames are counted like real
 * ones, so a lock response does not reveal which accounts exist.
 */

export const MAX_FAILED_LOGINS = 5;
export const LOCK_DURATION_MS = 15 * 60 * 1000;
/** Upper bound on tracked (IP, username) pairs; protects memory, not accounts. */
const MAX_ENTRIES = 10_000;

interface Entry {
  failures: number;
  /** Failures older than the lock duration no longer count. */
  windowStart: number;
  lockedUntil: number | null;
}

export interface LoginThrottle {
  isLocked(ip: string, username: string): boolean;
  /** Counts a failure; true when this one locked the pair. */
  recordFailure(ip: string, username: string): boolean;
  reset(ip: string, username: string): void;
}

export function createLoginThrottle(now: () => number = Date.now): LoginThrottle {
  const entries = new Map<string, Entry>();
  const keyOf = (ip: string, username: string) => `${ip}\n${username.trim().toLowerCase()}`;

  function expired(entry: Entry, at: number): boolean {
    return entry.lockedUntil === null
      ? at - entry.windowStart >= LOCK_DURATION_MS
      : at >= entry.lockedUntil;
  }

  function prune(at: number): void {
    for (const [key, entry] of entries) {
      if (expired(entry, at)) {
        entries.delete(key);
      }
    }
    // Still full: drop the oldest pairs (Map keeps insertion order).
    for (const key of entries.keys()) {
      if (entries.size < MAX_ENTRIES) {
        break;
      }
      entries.delete(key);
    }
  }

  return {
    isLocked(ip, username) {
      const entry = entries.get(keyOf(ip, username));
      return entry?.lockedUntil != null && now() < entry.lockedUntil;
    },

    recordFailure(ip, username) {
      const at = now();
      const key = keyOf(ip, username);
      let entry = entries.get(key);
      if (entry === undefined || expired(entry, at)) {
        if (entry === undefined && entries.size >= MAX_ENTRIES) {
          prune(at);
        }
        entry = { failures: 0, windowStart: at, lockedUntil: null };
        entries.set(key, entry);
      }
      entry.failures += 1;
      if (entry.failures >= MAX_FAILED_LOGINS) {
        entry.lockedUntil = at + LOCK_DURATION_MS;
        return true;
      }
      return false;
    },

    reset(ip, username) {
      entries.delete(keyOf(ip, username));
    },
  };
}
