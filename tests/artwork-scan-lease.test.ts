import { describe, expect, it } from 'vitest';
import { claimOwned, renewClaim, type OwnedClaimStore } from '../server/redis/claim';

function storeWithOwner() {
  const keys = new Map<string, string>();
  const store: OwnedClaimStore = {
    async set(key, value) {
      if (keys.has(key)) return null;
      keys.set(key, value);
      return 'OK';
    },
    async eval(script, _count, key, token) {
      if (keys.get(key!) !== token) return 0;
      if (script.includes('pexpire')) return 1;
      keys.delete(key!);
      return 1;
    },
  };
  return { store, keys };
}

describe('artwork scan lease', () => {
  it('renews only the current worker claim', async () => {
    const { store, keys } = storeWithOwner();
    await claimOwned(store, 'artwork', 1_000, 'first');

    expect(await renewClaim(store, 'artwork', 'first', 1_000)).toBe(true);
    expect(keys.get('artwork')).toBe('first');
    expect(await renewClaim(store, 'artwork', 'second', 1_000)).toBe(false);
    expect(keys.get('artwork')).toBe('first');
  });
});
