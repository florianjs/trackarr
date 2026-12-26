import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { afterEach, expect, it, vi } from 'vitest';

const databaseUrl = process.env.ARTWORK_TEST_DATABASE_URL;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

// Run only against the disposable PostgreSQL database supplied by CI. The
// ledger deliberately uses real transactions and advisory locks, so a mock
// cannot verify its cross-worker guarantee.
it.skipIf(!databaseUrl)('keeps an hourly artwork budget durable and idempotent', async () => {
  expect(['localhost', '127.0.0.1']).toContain(new URL(databaseUrl!).hostname);
  const schemaName = 'artwork_budget_test_' + String(Date.now()) + '_' + Math.random().toString(36).slice(2);
  const scopedUrl = new URL(databaseUrl!);
  scopedUrl.searchParams.set('options', '-c search_path=' + schemaName);
  const migration = await readFile(new URL('../server/db/migrations/0060_artwork_enrichment_budget.sql', import.meta.url), 'utf8');
  const bootstrap = postgres(databaseUrl!, { max: 1, onnotice: () => {} });
  try {
    // CI starts a disposable empty database. The migration must also remain
    // safe when the regular startup path applies it again.
    await bootstrap.unsafe('create schema ' + schemaName);
    await bootstrap.unsafe('set search_path to ' + schemaName);
    await bootstrap.unsafe(migration);
    await bootstrap.unsafe(migration);
  } finally {
    await bootstrap.end();
  }

  vi.stubEnv('DATABASE_URL', scopedUrl.toString());
  vi.stubEnv('DB_POOL_MAX', '4');

  let closeDatabase: (() => Promise<void>) | undefined;
  const {
    artworkBudgetWindow,
    getArtworkBudgetUsed,
    reserveArtworkBudget,
  } = await import('../server/utils/artworkBudget');
  const window = artworkBudgetWindow();
  const suffix = String(Date.now()) + '-' + Math.random().toString(36).slice(2);
  const releases = ['first', 'second', 'third'].map(id => id + '-' + suffix);

  try {
    const database = await import('../server/db');
    closeDatabase = database.closeDatabase;
    const results = await Promise.all([
      reserveArtworkBudget(window, 2, releases[0]!),
      reserveArtworkBudget(window, 2, releases[1]!),
      reserveArtworkBudget(window, 2, releases[2]!),
    ]);
    expect(results.filter(result => result === 'reserved')).toHaveLength(2);
    expect(results).toContain('exhausted');
    const reservedRelease = releases[results.indexOf('reserved')]!;
    expect(await reserveArtworkBudget(window, 2, reservedRelease)).toBe('already_reserved');
    expect(await getArtworkBudgetUsed(window)).toBe(2);
  } finally {
    await closeDatabase?.();
    const cleanup = postgres(databaseUrl!, { max: 1, onnotice: () => {} });
    try {
      await cleanup.unsafe('drop schema if exists ' + schemaName + ' cascade');
    } finally {
      await cleanup.end();
    }
  }
}, 30_000);
