import type { H3Event } from 'h3';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db';
import { requireAuthSession } from './adminAuth';
import { rateLimit, RATE_LIMITS } from './rateLimit';
import { infoHashSchema, validateParam } from './schemas';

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
