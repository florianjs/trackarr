import { and, eq, lt, sql } from 'drizzle-orm';
import { db, schema } from '../db';

const HOUR_MS = 3_600_000;

export type ArtworkBudgetReservation = 'reserved' | 'already_reserved' | 'exhausted';

/** An absolute UTC hour makes every application node charge the same window. */
export function artworkBudgetWindow(now = Date.now()): number {
  return now - (now % HOUR_MS);
}

function validWindow(window: number): boolean {
  return Number.isSafeInteger(window) && window >= 0;
}

function validLimit(limit: number): boolean {
  return Number.isSafeInteger(limit) && limit > 0;
}

/** Read the durable count. A missing row is an unused window. */
export async function getArtworkBudgetUsed(window: number): Promise<number> {
  if (!validWindow(window)) throw new RangeError('Invalid artwork budget window');
  const [row] = await db.select({
    used: sql<number>`coalesce(max(${schema.artworkEnrichmentBudgetReservations.position}), 0)`,
  })
    .from(schema.artworkEnrichmentBudgetReservations)
    .where(eq(schema.artworkEnrichmentBudgetReservations.windowStart, window))
    .limit(1);
  return Number(row?.used ?? 0);
}

/**
 * Charge a release exactly once in an hourly window. The transaction-scoped
 * advisory lock serializes the small ledger transaction across app nodes.
 */
export async function reserveArtworkBudget(
  window: number,
  limit: number,
  torrentId: string,
): Promise<ArtworkBudgetReservation> {
  if (!validWindow(window)) throw new RangeError('Invalid artwork budget window');
  if (!validLimit(limit)) throw new RangeError('Invalid artwork budget limit');
  if (!torrentId) throw new RangeError('Missing artwork budget torrent');

  return db.transaction(async tx => {
    // A stable 64-bit lock key allows safe positive integer window values.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${String(window)}, 7202670))`);

    const [existing] = await tx.select({ torrentId: schema.artworkEnrichmentBudgetReservations.torrentId })
      .from(schema.artworkEnrichmentBudgetReservations)
      .where(and(
        eq(schema.artworkEnrichmentBudgetReservations.windowStart, window),
        eq(schema.artworkEnrichmentBudgetReservations.torrentId, torrentId),
      ))
      .limit(1);
    if (existing) return 'already_reserved';

    const [budget] = await tx.select({
      used: sql<number>`coalesce(max(${schema.artworkEnrichmentBudgetReservations.position}), 0)`,
    })
      .from(schema.artworkEnrichmentBudgetReservations)
      .where(eq(schema.artworkEnrichmentBudgetReservations.windowStart, window))
      .limit(1);
    const used = Number(budget?.used ?? 0);
    if (used >= limit) return 'exhausted';

    const position = used + 1;
    const inserted = await tx.insert(schema.artworkEnrichmentBudgetReservations)
      .values({ windowStart: window, torrentId, position })
      .onConflictDoNothing()
      .returning({ torrentId: schema.artworkEnrichmentBudgetReservations.torrentId });
    if (!inserted.length) return 'already_reserved';

    // A new window is the bounded cleanup point. Keep its direct predecessor
    // for observability while no worker can still reserve an older hour.
    if (used === 0) {
      await tx.delete(schema.artworkEnrichmentBudgetReservations)
        .where(lt(schema.artworkEnrichmentBudgetReservations.windowStart, window - HOUR_MS));
    }
    return 'reserved';
  });
}
