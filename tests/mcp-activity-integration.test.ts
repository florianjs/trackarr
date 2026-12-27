import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const databaseUrl = process.env.ARTWORK_TEST_DATABASE_URL;
const redisUrl = process.env.ARTWORK_TEST_REDIS_URL;

it.skipIf(!databaseUrl || !redisUrl)('fences late MCP activity writes without holding the panic lock', async () => {
  for (const url of [databaseUrl!, redisUrl!]) {
    expect(['localhost', '127.0.0.1']).toContain(new URL(url).hostname);
  }
  const suffix = randomUUID().replaceAll('-', '');
  const schemaName = 'mcp_activity_test_' + suffix;
  const prefix = 'test:mcp:activity:' + suffix + ':';
  const scopedDatabase = new URL(databaseUrl!);
  scopedDatabase.searchParams.set('options', '-c search_path=' + schemaName);
  const control = postgres(databaseUrl!, { max: 1, onnotice: () => {} });
  const cache = new Redis(redisUrl!, { keyPrefix: prefix, lazyConnect: true, retryStrategy: () => null });
  const record = {
    connectionId: 'connection', userId: 'member', clientId: 'client',
    kind: 'read' as const, outcome: 'ok' as const, durationMs: 1, log: true,
  };
  let closeDatabase: (() => Promise<void>) | undefined;

  vi.stubEnv('DATABASE_URL', scopedDatabase.toString());
  vi.stubEnv('REDIS_KEY_PREFIX', prefix);
  vi.doMock('../server/redis/client', () => ({ redis: cache }));
  try {
    await control.begin(async tx => {
      await tx`create schema ${tx(schemaName)}`;
      await tx`select set_config('search_path', ${schemaName}, true)`;
      await tx`create table panic_state (id text primary key, is_encrypted boolean not null)`;
      await tx`create table settings (key text primary key)`;
      await tx`create table mcp_connections (id text primary key, user_id text not null)`;
      await tx`insert into mcp_connections values ('connection', 'member')`;
    });
    await cache.connect();
    closeDatabase = (await import('../server/db')).closeDatabase;
    const { PANIC_LOCK_ID } = await import('../server/utils/panic');
    const { recordMcpActivity } = await import('../server/utils/mcpActivity');
    const { purgePanicRedisData } = await import('../server/utils/panicPurge');

    await recordMcpActivity(record);
    const [journalId] = await cache.zrange('mcp:activity:journal-index', 0, 0);
    expect(journalId).toBeTruthy();
    expect(await cache.ttl('mcp:activity:journal-entry:' + journalId)).toBeGreaterThan(604_790);

    const evalNormally = cache.eval.bind(cache);
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const delayed = vi.spyOn(cache, 'eval').mockImplementationOnce(async (...args) => {
      entered.resolve();
      await finish.promise;
      return evalNormally(...args);
    });
    const writing = recordMcpActivity(record);
    try {
      await Promise.race([entered.promise, writing]);
      expect(delayed).toHaveBeenCalledOnce();
      const [lock] = await control`select pg_try_advisory_xact_lock(${PANIC_LOCK_ID}) as acquired`;
      expect(lock?.acquired).toBe(true);
      await purgePanicRedisData();
    } finally {
      finish.resolve();
      await writing;
      delayed.mockRestore();
    }
    expect(await cache.exists('mcp:activity:stats', 'mcp:activity:journal-index')).toBe(0);
    expect(await cache.get('mcp:activity:journal-entry:' + journalId)).toBeNull();

    await control`insert into ${control(schemaName)}.settings values ('panic_redis_purge_pending')`;
    await recordMcpActivity(record);
    expect(await cache.exists('mcp:activity:stats')).toBe(0);

    const deletionQueued = Promise.withResolvers<void>();
    const releaseDeletion = Promise.withResolvers<void>();
    const deletionFinished = Promise.withResolvers<unknown>();
    let deletionStarted = false;
    const lateDeletion = vi.spyOn(cache, 'eval').mockImplementation(async (...args) => {
      // Generation installation also uses EVAL, but only the fixed-key
      // deletion touches multiple Redis keys.
      if (Number(args[1]) === 1) return evalNormally(...args);
      deletionStarted = true;
      deletionQueued.resolve();
      await releaseDeletion.promise;
      try {
        const result = await evalNormally(...args);
        deletionFinished.resolve(result);
        return result;
      } catch (error) {
        deletionFinished.reject(error);
        throw error;
      }
    });
    try {
      const cleanup = purgePanicRedisData(undefined, 500);
      await Promise.race([deletionQueued.promise, cleanup]);
      expect(deletionStarted).toBe(true);
      expect((await cleanup).complete).toBe(false);
      await cache.set('mcp:activity:stats', 'new generation fixture', 'EX', 60);
      releaseDeletion.resolve();
      expect(await deletionFinished.promise).toBe(-1);
      expect(await cache.get('mcp:activity:stats')).toBe('new generation fixture');
    } finally {
      releaseDeletion.resolve();
      lateDeletion.mockRestore();
    }
  } finally {
    await closeDatabase?.();
    cache.disconnect();
    await control`drop schema if exists ${control(schemaName)} cascade`;
    await control.end();
    vi.doUnmock('../server/redis/client');
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
