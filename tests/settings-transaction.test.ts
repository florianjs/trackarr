import { beforeEach, describe, expect, it, vi } from 'vitest';

// A settings read made inside a transaction must run on the transaction's own
// connection. On the pool, it waits for a second connection while holding the
// first: with every connection held that way, nothing ever frees them.

const state = vi.hoisted(() => ({ poolReads: 0, release: [] as (() => void)[] }));

function executor(onRead: () => void, rows: { value: string }[], wait = false) {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            onRead();
            if (wait) await new Promise<void>((resolve) => state.release.push(resolve));
            return rows;
          },
        }),
      }),
    }),
  };
}

vi.mock('../server/tracker/client', () => ({ invalidateTracker: vi.fn() }));
vi.mock('../server/db', () => ({
  db: executor(() => state.poolReads++, [{ value: 'from-pool' }], true),
  schema: {},
}));

import { getSetting, type SettingsExecutor } from '../server/utils/settings';

const releasePool = () => state.release.splice(0).forEach((resolve) => resolve());

describe('settings read inside a transaction', () => {
  beforeEach(() => {
    state.poolReads = 0;
    state.release.length = 0;
  });

  it('uses the transaction, never the pool', async () => {
    let txReads = 0;
    const tx = executor(() => txReads++, [{ value: 'from-tx' }]) as unknown as SettingsExecutor;
    await expect(getSetting('tx_only_key', tx)).resolves.toBe('from-tx');
    expect(txReads).toBe(1);
    expect(state.poolReads).toBe(0);
  });

  it('serves the next readers from the cache, whoever asks', async () => {
    let txReads = 0;
    const tx = executor(() => txReads++, [{ value: 'cached' }]) as unknown as SettingsExecutor;
    await getSetting('cached_key', tx);
    await expect(getSetting('cached_key')).resolves.toBe('cached');
    await expect(getSetting('cached_key', tx)).resolves.toBe('cached');
    expect(txReads).toBe(1);
    expect(state.poolReads).toBe(0);
  });

  it('shares one pool read between callers arriving together', async () => {
    const readers = Promise.all(Array.from({ length: 50 }, () => getSetting('shared_key')));
    await Promise.resolve();
    expect(state.poolReads).toBe(1);
    releasePool();
    expect(new Set(await readers)).toEqual(new Set(['from-pool']));
    // Answered: the next expiry reads again instead of reusing a settled promise
    await expect(getSetting('shared_key')).resolves.toBe('from-pool');
    expect(state.poolReads).toBe(1);
  });

  it('does not make a transaction wait for a pool read in progress', async () => {
    const slow = getSetting('contended_key');
    let txReads = 0;
    const tx = executor(() => txReads++, [{ value: 'from-tx' }]) as unknown as SettingsExecutor;
    await expect(getSetting('contended_key', tx)).resolves.toBe('from-tx');
    expect(txReads).toBe(1);
    releasePool();
    await slow;
  });
});
