import type { H3Event } from 'h3';
import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { nativeTmdbKind } from '../../shared/utils/artworkEnrichment';
import { requireAuthSession } from './adminAuth';
import { rateLimit, RATE_LIMITS } from './rateLimit';
import { infoHashSchema, validateParam } from './schemas';
import { PANIC_LOCK_ID } from './panic';
import { BANNER_NAME_RE, POSTER_NAME_RE, POSTER_MAX_INPUT_BYTES } from './poster';
import { getArtworkHoldRevision } from './artworkHold';
import { artworkCacheEpoch } from './artworkCache';
import { ownedOrStaff, torrentChanged, type EditableTorrent } from './torrentWriter';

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
    columns: {
      id: true,
      infoHash: true,
      uploaderId: true,
      categoryId: true,
      poster: true,
      banner: true,
      tmdbId: true,
      imdbId: true,
    },
  });
  if (!torrent) throw createError({ statusCode: 404, message: 'Torrent not found' });
  if (torrent.uploaderId !== user.id && !user.isAdmin && !user.isModerator) {
    throw createError({ statusCode: 403, message: 'You do not have permission to edit this torrent' });
  }
  return { ...torrent, editor: user };
}

/**
 * Point the torrent at a new poster (or none) and delete the previous image,
 * in one transaction under the panic lock (shared, as other edits): a panic
 * encryption either runs first and this is refused, or waits for it. The row
 * lock orders concurrent replacements, so each old image is deleted once.
 */
export async function replacePoster(
  { id: torrentId, editor }: EditableTorrent,
  next: { name: string; data: Buffer } | null,
  kind: 'poster' | 'banner' = 'poster',
  options: {
    clearHold?: boolean;
    expected?: {
      artwork: string | null;
      categoryId: string | null;
      tmdbId: number | null;
      media: 'movie' | 'tv';
      holdRevision: string | null;
      cacheEpoch?: number;
    };
  } = {},
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [state] = await tx.select().from(schema.panicState).limit(1);
    if (state?.isEncrypted) {
      throw createError({ statusCode: 503, message: 'Torrents cannot be edited while the site is locked' });
    }
    const [row] = await tx
      .select({
        previous: schema.torrents[kind],
        categoryId: schema.torrents.categoryId,
        tmdbId: schema.torrents.tmdbId,
      })
      .from(schema.torrents)
      .where(and(eq(schema.torrents.id, torrentId), ownedOrStaff(editor)))
      .for('update');
    if (!row) throw torrentChanged();
    if (options.expected) {
      if (options.expected.cacheEpoch !== undefined && await artworkCacheEpoch(tx) !== options.expected.cacheEpoch) {
        throw createError({ statusCode: 409, message: 'Artwork changed since its preview' });
      }
      const [category] = row.categoryId ? await tx.select({ newznabId: schema.categories.newznabId })
        .from(schema.categories)
        .where(eq(schema.categories.id, row.categoryId))
        .for('share') : [];
      const holdRevision = await getArtworkHoldRevision(torrentId, kind, tx);
      if (
        row.previous !== options.expected.artwork
        || row.categoryId !== options.expected.categoryId
        || row.tmdbId !== options.expected.tmdbId
        || nativeTmdbKind(category?.newznabId ?? null) !== options.expected.media
        || holdRevision !== options.expected.holdRevision
      ) {
        throw createError({ statusCode: 409, message: 'Artwork changed since its preview' });
      }
    }

    if (next) {
      await tx.insert(schema.uploads).values({ name: next.name, contentType: 'image/webp', data: next.data });
    }
    await tx.update(schema.torrents).set({ [kind]: next?.name ?? null }).where(eq(schema.torrents.id, torrentId));
    if (options.clearHold) {
      await tx.delete(schema.torrentArtworkHolds).where(and(
        eq(schema.torrentArtworkHolds.torrentId, torrentId),
        eq(schema.torrentArtworkHolds.kind, kind),
      ));
    }
    const validName = kind === 'banner' ? BANNER_NAME_RE : POSTER_NAME_RE;
    if (row.previous && validName.test(row.previous)) {
      await tx.delete(schema.uploads).where(eq(schema.uploads.name, row.previous));
    }
  });
}

/**
 * Resume automatic enrichment only for the hold inspected by the editor.
 *
 * A retry may arrive after somebody has made a newer decision to keep the
 * slot empty. Comparing the hold revision while the torrent row is locked
 * keeps that newer decision intact.
 */
export async function resumeArtworkEnrichment(
  { id: torrentId, editor }: EditableTorrent,
  kind: 'poster' | 'banner',
  expectedHoldRevision: string | null,
  expectedCacheEpoch?: number,
): Promise<void> {
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [state] = await tx.select().from(schema.panicState).limit(1);
    if (state?.isEncrypted) {
      throw createError({ statusCode: 503, message: 'Torrents cannot be edited while the site is locked' });
    }
    if (expectedCacheEpoch !== undefined && await artworkCacheEpoch(tx) !== expectedCacheEpoch) {
      throw createError({ statusCode: 409, message: 'Artwork changed since its preview' });
    }
    const [row] = await tx.select({ id: schema.torrents.id })
      .from(schema.torrents)
      .where(and(eq(schema.torrents.id, torrentId), ownedOrStaff(editor)))
      .for('update');
    if (!row) throw torrentChanged();
    const holdRevision = await getArtworkHoldRevision(torrentId, kind, tx);
    if (!holdRevision) return;
    if (holdRevision !== expectedHoldRevision) {
      throw createError({ statusCode: 409, message: 'Artwork changed since its preview' });
    }
    await tx.delete(schema.torrentArtworkHolds).where(and(
      eq(schema.torrentArtworkHolds.torrentId, torrentId),
      eq(schema.torrentArtworkHolds.kind, kind),
    ));
  });
}

export async function readArtwork(event: H3Event) {
  const length = Number(getHeader(event, 'content-length') || 0);
  if (!length) throw createError({ statusCode: 411, message: 'Content-Length required' });
  if (length > POSTER_MAX_INPUT_BYTES + 64 * 1024) {
    throw createError({ statusCode: 413, message: 'Image too large (max 10MB)' });
  }
  const file = (await readMultipartFormData(event))?.find((f) => f.name === 'image');
  if (!file?.data?.length) throw createError({ statusCode: 400, message: 'No image uploaded' });
  return file.data;
}
