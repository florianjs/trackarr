import type { H3Event } from 'h3';
import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { requireAuthSession } from './adminAuth';
import { rateLimit, RATE_LIMITS } from './rateLimit';
import { infoHashSchema, validateParam } from './schemas';
import { PANIC_LOCK_ID } from './panic';
import { POSTER_NAME_RE } from './poster';

/**
 * Torrent whose poster the session may change: owner or staff, and not while
 * panic mode has the site locked (posters would show the encrypted content).
 */
export async function requirePosterEditor(event: H3Event) {
  await rateLimit(event, RATE_LIMITS.mutation);
  const { user } = await requireAuthSession(event);

  const [panic] = await db.select().from(schema.panicState).limit(1);
  if (panic?.isEncrypted) {
    throw createError({ statusCode: 503, message: 'Torrents cannot be edited while the site is locked' });
  }

  const infoHash = validateParam(event, 'hash', infoHashSchema);
  const torrent = await db.query.torrents.findFirst({
    where: eq(schema.torrents.infoHash, infoHash),
    columns: { id: true, infoHash: true, uploaderId: true, poster: true, tmdbId: true, imdbId: true },
  });
  if (!torrent) throw createError({ statusCode: 404, message: 'Torrent not found' });
  if (torrent.uploaderId !== user.id && !user.isAdmin && !user.isModerator) {
    throw createError({ statusCode: 403, message: 'You do not have permission to edit this torrent' });
  }
  return torrent;
}

/**
 * Point the torrent at a new poster (or none) and delete the previous image,
 * in one transaction under the panic lock (shared, as other edits): a panic
 * encryption either runs first and this is refused, or waits for it. The row
 * lock orders concurrent replacements, so each old image is deleted once.
 */
export async function replacePoster(torrentId: string, next: { name: string; data: Buffer } | null): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [state] = await tx.select().from(schema.panicState).limit(1);
    if (state?.isEncrypted) {
      throw createError({ statusCode: 503, message: 'Torrents cannot be edited while the site is locked' });
    }
    const [row] = await tx
      .select({ poster: schema.torrents.poster })
      .from(schema.torrents)
      .where(eq(schema.torrents.id, torrentId))
      .for('update');
    if (!row) throw createError({ statusCode: 404, message: 'Torrent not found' });

    if (next) {
      await tx.insert(schema.uploads).values({ name: next.name, contentType: 'image/webp', data: next.data });
    }
    await tx.update(schema.torrents).set({ poster: next?.name ?? null }).where(eq(schema.torrents.id, torrentId));
    if (row.poster && POSTER_NAME_RE.test(row.poster)) {
      await tx.delete(schema.uploads).where(eq(schema.uploads.name, row.poster));
    }
  });
}
