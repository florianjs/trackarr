import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { PANIC_LOCK_ID } from './panic';

// This is operational state, not configuration. It deliberately survives a
// restore so work which began before a panic cannot populate the cache later.
const ARTWORK_CACHE_EPOCH_KEY = 'artwork_cache_epoch';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function parseEpoch(value: string | null | undefined): number {
  const epoch = Number(value ?? 0);
  return Number.isSafeInteger(epoch) && epoch >= 0 ? epoch : 0;
}

export async function artworkCacheEpoch(tx?: Transaction): Promise<number> {
  if (!tx) return db.transaction(current => artworkCacheEpoch(current));
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
  const [panic] = await tx.select({ locked: schema.panicState.isEncrypted })
    .from(schema.panicState).limit(1);
  if (panic?.locked) throw createError({ statusCode: 423, message: 'Artwork cache is unavailable while panic mode is active' });
  const [row] = await tx.select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, ARTWORK_CACHE_EPOCH_KEY))
    .limit(1);
  return parseEpoch(row?.value);
}

/**
 * Run one short cache access only if no panic occurred since `epoch` was read.
 * The shared panic lock orders this Redis operation before encryption and its
 * purge, while the durable epoch rejects a request that outlived a restore.
 */
export async function withArtworkCache<T>(epoch: number, operation: () => Promise<T>): Promise<T> {
  return db.transaction(async tx => {
    if (await artworkCacheEpoch(tx) !== epoch) {
      throw createError({ statusCode: 409, message: 'Artwork cache changed during panic mode' });
    }
    return operation();
  });
}

/** Called inside the exclusive panic transaction before the encrypted state commits. */
export async function advanceArtworkCacheEpoch(tx: Transaction): Promise<number> {
  const [row] = await tx.select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, ARTWORK_CACHE_EPOCH_KEY))
    .limit(1);
  const next = parseEpoch(row?.value) + 1;
  await tx.insert(schema.settings).values({ key: ARTWORK_CACHE_EPOCH_KEY, value: String(next), updatedAt: new Date() })
    .onConflictDoUpdate({
      target: schema.settings.key,
      set: { value: String(next), updatedAt: new Date() },
    });
  return next;
}
