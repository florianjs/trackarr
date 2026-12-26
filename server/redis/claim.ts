/**
 * Cross-node coordination: the first caller to claim a key wins until it
 * expires. Lets several app nodes share Redis without double-processing an
 * announce or running the same periodic job twice.
 */

export interface ClaimStore {
  set(key: string, value: string, px: 'PX', ttlMs: number, nx: 'NX'): Promise<'OK' | null>;
}

export async function claim(store: ClaimStore, key: string, ttlMs: number): Promise<boolean> {
  return (await store.set(key, '1', 'PX', ttlMs, 'NX')) === 'OK';
}

export interface OwnedClaimStore extends ClaimStore {
  eval(script: string, numKeys: number, ...args: string[]): Promise<unknown>;
}

// Deleted only by the one who holds it: a claim that expired and was taken
// by someone else is theirs
const RELEASE_SCRIPT = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0`;

/** Like claim(), but returns a token that releaseClaim() needs: null when someone else holds the key. */
export async function claimOwned(
  store: ClaimStore,
  key: string,
  ttlMs: number,
  token: string
): Promise<string | null> {
  return (await store.set(key, token, 'PX', ttlMs, 'NX')) === 'OK' ? token : null;
}

/** Gives a claim back before it expires. Does nothing if it is no longer the caller's. */
export async function releaseClaim(store: OwnedClaimStore, key: string, token: string): Promise<boolean> {
  return (await store.eval(RELEASE_SCRIPT, 1, key, token)) === 1;
}

const RENEW_SCRIPT = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) end return 0`;

/** Keeps a claim for ttlMs more. False when it expired or is someone else's: the caller must stop. */
export async function renewClaim(store: OwnedClaimStore, key: string, token: string, ttlMs: number): Promise<boolean> {
  return (await store.eval(RENEW_SCRIPT, 1, key, token, String(ttlMs))) === 1;
}
