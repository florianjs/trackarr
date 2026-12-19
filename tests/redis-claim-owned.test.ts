import { describe, expect, it } from 'vitest';
import { claimOwned, releaseClaim, type OwnedClaimStore } from '../server/redis/claim';

/** The two Redis commands used, with the semantics of the release script */
function fakeStore() {
  const keys = new Map<string, string>();
  const store: OwnedClaimStore = {
    async set(key, value) {
      if (keys.has(key)) return null;
      keys.set(key, value);
      return 'OK';
    },
    async eval(_script, _numKeys, key, token) {
      if (keys.get(key!) !== token) return 0;
      keys.delete(key!);
      return 1;
    },
  };
  return { store, keys };
}

describe('claimOwned / releaseClaim', () => {
  it('gives the key to the first caller only', async () => {
    const { store } = fakeStore();
    expect(await claimOwned(store, 'k', 30_000, 'a')).toBe('a');
    expect(await claimOwned(store, 'k', 30_000, 'b')).toBeNull();
  });

  it('lets the holder give the key back, so the next caller gets it', async () => {
    const { store } = fakeStore();
    await claimOwned(store, 'k', 30_000, 'a');
    expect(await releaseClaim(store, 'k', 'a')).toBe(true);
    expect(await claimOwned(store, 'k', 30_000, 'b')).toBe('b');
  });

  it('does not delete a claim that expired and was taken by someone else', async () => {
    const { store, keys } = fakeStore();
    await claimOwned(store, 'k', 30_000, 'a');
    keys.delete('k'); // expired
    await claimOwned(store, 'k', 30_000, 'b');
    expect(await releaseClaim(store, 'k', 'a')).toBe(false);
    expect(keys.get('k')).toBe('b');
  });

  it('releases with a script that compares before it deletes', async () => {
    let script = '';
    const store: OwnedClaimStore = {
      set: async () => 'OK',
      eval: async (text) => {
        script = text;
        return 1;
      },
    };
    await releaseClaim(store, 'k', 'a');
    expect(script).toMatch(/get.*KEYS\[1\].*==\s*ARGV\[1\].*del/s);
  });
});
