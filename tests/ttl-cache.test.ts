import { describe, it, expect } from 'vitest';
import { TtlCache } from '../server/utils/ttlCache';

describe('TtlCache', () => {
  it('expires entries after the ttl', () => {
    let now = 0;
    const cache = new TtlCache<string, number>(1000, 10, () => now);
    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);
    now = 999;
    expect(cache.get('a')).toBe(1);
    now = 1000;
    expect(cache.get('a')).toBeUndefined();
  });

  it('evicts the oldest entry when full', () => {
    const cache = new TtlCache<string, number>(1000, 2);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe(2);
    expect(cache.get('c')).toBe(3);
  });

  it('keeps FIFO order across updates, expiry, deletion, reinsertion and clear', () => {
    let now = 0;
    const cache = new TtlCache<string, number>(10, 3, () => now);
    cache.set('a', 1);
    cache.set('b', 2);
    now = 5;
    cache.set('c', 3);
    cache.set('d', 4); // evicts a
    now = 10;
    expect(cache.get('b')).toBeUndefined();
    cache.set('b', 5);
    cache.set('c', 6); // updating a value keeps its place
    cache.delete('d');
    cache.set('d', 7);
    cache.set('e', 8);
    expect(cache.get('c')).toBeUndefined();
    cache.set('f', 9);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('d')).toBe(7);
    cache.clear();
    for (const key of ['f', 'e', 'd', 'c']) cache.set(key, 1);
    expect(cache.get('f')).toBeUndefined();
    expect(cache.size).toBe(3);
  });

  it('evicts exactly one oldest key per insert over many cache rotations', () => {
    const cache = new TtlCache<number, number>(1000, 100, () => 0);
    for (let i = 0; i < 3000; i++) {
      cache.set(i, i);
      if (i < 100) continue;
      expect(cache.get(i - 100)).toBeUndefined();
      expect(cache.get(i - 99)).toBe(i - 99);
    }
    expect(cache.size).toBe(100);
  });

  it.each(['delete', 'expire'])('releases the eviction cursor when %s empties the cache', mode => {
    let now = 0;
    const cache = new TtlCache<number, number>(10, 4, () => now);
    for (let i = 0; i < 5; i++) cache.set(i, i);
    now = 11;
    for (let i = 1; i < 5; i++) {
      if (mode === 'delete') cache.delete(i);
      else cache.get(i);
    }
    expect(cache.size).toBe(0);
    // A live iterator can retain the backing tables of the empty Map.
    expect(cache).toHaveProperty('oldest', undefined);
  });

  it('shares one load between concurrent callers', async () => {
    const cache = new TtlCache<string, number>(1000);
    let loads = 0;
    const load = async () => {
      loads++;
      await new Promise((r) => setTimeout(r, 5));
      return 42;
    };
    const values = await Promise.all([cache.getOrLoad('k', load), cache.getOrLoad('k', load)]);
    expect(values).toEqual([42, 42]);
    expect(loads).toBe(1);
    expect(await cache.getOrLoad('k', load)).toBe(42);
    expect(loads).toBe(1);
  });

  it('does not cache failed loads', async () => {
    const cache = new TtlCache<string, number>(1000);
    await expect(cache.getOrLoad('k', () => Promise.reject(new Error('db down')))).rejects.toThrow();
    expect(await cache.getOrLoad('k', async () => 7)).toBe(7);
  });

  it('caches null values (negative lookups)', async () => {
    const cache = new TtlCache<string, number | null>(1000);
    let loads = 0;
    await cache.getOrLoad('missing', async () => { loads++; return null; });
    await cache.getOrLoad('missing', async () => { loads++; return null; });
    expect(loads).toBe(1);
  });
});

describe('TtlCache invalidation during a load', () => {
  function deferred<T>() {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  }

  it('does not cache a result loaded before clear()', async () => {
    const cache = new TtlCache<string, string>(1000);
    const slow = deferred<string>();
    const first = cache.getOrLoad('user', () => slow.promise);

    cache.clear(); // e.g. the user was banned while the row was being read
    const second = cache.getOrLoad('user', async () => 'banned');

    slow.resolve('not banned');
    expect(await first).toBe('not banned'); // the original caller still gets its answer
    expect(await second).toBe('banned'); // later callers do not share the stale load
    expect(cache.get('user')).toBe('banned');
  });

  it('does not cache a result loaded before delete()', async () => {
    const cache = new TtlCache<string, string>(1000);
    const slow = deferred<string>();
    const first = cache.getOrLoad('k', () => slow.promise);
    cache.delete('k');
    slow.resolve('old');
    await first;
    expect(cache.get('k')).toBeUndefined();
  });
});
