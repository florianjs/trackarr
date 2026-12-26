import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import Redis from 'ioredis';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const databaseUrl = process.env.ARTWORK_TEST_DATABASE_URL;
const redisUrl = process.env.ARTWORK_TEST_REDIS_URL;

it.skipIf(!databaseUrl || !redisUrl)('purges artwork and rejects cache writes from before panic', async () => {
  for (const url of [databaseUrl!, redisUrl!]) {
    expect(['localhost', '127.0.0.1']).toContain(new URL(url).hostname);
  }
  const suffix = randomUUID().replaceAll('-', '');
  const schemaName = 'artwork_cache_test_' + suffix;
  const prefix = 'test:artwork:panic:' + suffix + ':';
  const scopedDatabase = new URL(databaseUrl!);
  scopedDatabase.searchParams.set('options', '-c search_path=' + schemaName);
  const control = postgres(databaseUrl!, { max: 1, onnotice: () => {} });
  const cache = new Redis(redisUrl!, { keyPrefix: prefix, lazyConnect: true, retryStrategy: () => null });
  const image = 'artwork:0:tmdb:image:poster:movie:42';
  const otherArtwork = [
    'artwork:0:tmdb:metadata:movie:42',
    'artwork:0:tmdb:negative:movie:42',
    'artwork:preview:fixture',
  ];
  const trackerKey = 'tracker:settings:fixture';
  const entered = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  let write: Promise<unknown> | undefined;
  let closeDatabase: (() => Promise<void>) | undefined;

  vi.stubEnv('DATABASE_URL', scopedDatabase.toString());
  vi.stubEnv('REDIS_KEY_PREFIX', prefix);
  vi.stubGlobal('createError', (fields: { message: string }) => Object.assign(new Error(fields.message), fields));
  vi.doMock('../server/redis/client', () => ({ redis: cache }));

  try {
    await control.begin(async tx => {
      await tx`create schema ${tx(schemaName)}`;
      await tx`select set_config('search_path', ${schemaName}, true)`;
      await tx`create table settings (key text primary key, value text not null, updated_at timestamp not null)`;
      await tx`create table panic_state (id text primary key, is_encrypted boolean not null)`;
      await tx`insert into panic_state values ('singleton', false)`;
    });
    await cache.connect();
    const { db, closeDatabase: close } = await import('../server/db');
    closeDatabase = close;
    const { PANIC_LOCK_ID } = await import('../server/utils/panic');
    const { artworkCacheEpoch, withArtworkCache, advanceArtworkCacheEpoch } = await import('../server/utils/artworkCache');
    const { purgePanicRedisData } = await import('../server/utils/panicPurge');
    const epoch = await artworkCacheEpoch();

    await Promise.all([...otherArtwork, trackerKey].map(key => cache.set(key, 'fixture')));
    write = withArtworkCache(epoch, async () => {
      entered.resolve();
      await finish.promise;
      return cache.set(image, 'fixture');
    });
    await Promise.race([entered.promise, write]);
    const [lock] = await db.execute<{ acquired: boolean }>(
      sql`select pg_try_advisory_xact_lock(${PANIC_LOCK_ID}) as acquired`,
    );
    expect(lock?.acquired).toBe(false);
    finish.resolve();
    await write;

    await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(${PANIC_LOCK_ID})`);
      await advanceArtworkCacheEpoch(tx);
      await tx.execute(sql`update panic_state set is_encrypted = true`);
    });
    await purgePanicRedisData();
    expect(await cache.mget(image, ...otherArtwork)).toEqual([null, null, null, null]);
    expect(await cache.get(trackerKey)).toBe('fixture');
    await expect(withArtworkCache(epoch, () => cache.set(image, 'fixture'))).rejects.toMatchObject({ statusCode: 423 });

    await db.execute(sql`update panic_state set is_encrypted = false`);
    await expect(withArtworkCache(epoch, () => cache.set(image, 'fixture'))).rejects.toMatchObject({ statusCode: 409 });
    expect(await cache.get(image)).toBeNull();
    const newEpoch = await artworkCacheEpoch();
    expect(newEpoch).toBeGreaterThan(epoch);
    await expect(withArtworkCache(newEpoch, () => cache.get(trackerKey))).resolves.toBe('fixture');
  } finally {
    finish.resolve();
    await write?.catch(() => {});
    if (cache.status === 'ready') await cache.del(image, ...otherArtwork, trackerKey).catch(() => {});
    cache.disconnect();
    await closeDatabase?.();
    try {
      await control`drop schema if exists ${control(schemaName)} cascade`;
    } finally {
      await control.end();
      vi.doUnmock('../server/redis/client');
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  }
}, 30_000);
