import { and, eq, notExists, sql } from 'drizzle-orm';
import { db, schema } from '../db';

export type ArtworkSlot = 'poster' | 'banner';

/**
 * SQL predicate for an automatic compare-and-set update. It is deliberately
 * reusable so every enrichment provider follows the same opt-out rule.
 */
export function artworkHoldAbsent(torrentId: string | typeof schema.torrents.id, kind: ArtworkSlot) {
  return notExists(
    db.select({ one: sql<number>`1` })
      .from(schema.torrentArtworkHolds)
      .where(and(
        eq(schema.torrentArtworkHolds.torrentId, torrentId),
        eq(schema.torrentArtworkHolds.kind, kind),
      )),
  );
}

export async function getArtworkHoldRevision(
  torrentId: string,
  kind: ArtworkSlot,
  executor: Pick<typeof db, 'select'> = db,
): Promise<string | null> {
  const [row] = await executor.select({ revision: schema.torrentArtworkHolds.revision })
    .from(schema.torrentArtworkHolds)
    .where(and(
      eq(schema.torrentArtworkHolds.torrentId, torrentId),
      eq(schema.torrentArtworkHolds.kind, kind),
    ))
    .limit(1);
  return row?.revision ?? null;
}
