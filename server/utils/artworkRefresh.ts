import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db';
import { getArtworkHoldRevision, type ArtworkSlot } from './artworkHold';
import { requestArtworkFromProvider } from './artworkEnrichment';
import { optimizePoster } from './poster';
import { replacePoster } from './posterAccess';
import { downloadTmdbBackdrop, downloadTmdbPoster, findTmdbTitle, tmdbEnabled, type TmdbKind } from './tmdb';
import { readSecret } from './secrets';
import { nativeTmdbKind } from '../../shared/utils/artworkEnrichment';
import { redis } from '../redis/client';

const PREVIEW_TTL_MS = 5 * 60_000;
const PREVIEW_TTL_SECONDS = PREVIEW_TTL_MS / 1000;
const MAX_PREVIEW_BYTES = 1_500_000;

type TorrentForPreview = {
  id: string;
  categoryId: string | null;
  tmdbId: number | null;
  poster: string | null;
  banner: string | null;
};

type PreviewPayload = {
  version: 2;
  torrentId: string;
  kind: ArtworkSlot;
  tmdbId: number;
  categoryId: string | null;
  media: TmdbKind;
  artwork: string | null;
  holdRevision: string | null;
  expiresAt: number;
};

const base64Json = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

function signature(encoded: string) {
  return createHmac('sha256', readSecret('NUXT_APP_SECRET')).update('artwork-preview:1:').update(encoded).digest('base64url');
}

function signedToken(payload: PreviewPayload) {
  const encoded = base64Json(payload);
  return `${encoded}.${signature(encoded)}`;
}

const previewCacheKey = (token: string) => `artwork:preview:${createHash('sha256').update(token).digest('hex')}`;

export function parseArtworkPreviewToken(token: unknown): PreviewPayload {
  if (typeof token !== 'string' || token.length > 2048) throw createError({ statusCode: 400, message: 'Invalid artwork preview' });
  const [encoded, received, extra] = token.split('.');
  if (!encoded || !received || extra) throw createError({ statusCode: 400, message: 'Invalid artwork preview' });
  const expected = signature(encoded);
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  if (expectedBytes.length !== receivedBytes.length || !timingSafeEqual(expectedBytes, receivedBytes)) {
    throw createError({ statusCode: 403, message: 'Invalid artwork preview' });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw createError({ statusCode: 400, message: 'Invalid artwork preview' });
  }
  if (!payload || typeof payload !== 'object') {
    throw createError({ statusCode: 400, message: 'Invalid artwork preview' });
  }
  const value = payload as Partial<PreviewPayload>;
  if (
    value.version !== 2
    || typeof value.torrentId !== 'string'
    || (value.kind !== 'poster' && value.kind !== 'banner')
    || typeof value.tmdbId !== 'number' || !Number.isInteger(value.tmdbId) || value.tmdbId <= 0
    || (value.categoryId !== null && typeof value.categoryId !== 'string')
    || (value.media !== 'movie' && value.media !== 'tv')
    || (value.artwork !== null && typeof value.artwork !== 'string')
    || (value.holdRevision !== null && typeof value.holdRevision !== 'string')
    || typeof value.expiresAt !== 'number' || !Number.isFinite(value.expiresAt) || value.expiresAt < Date.now()
  ) {
    throw createError({ statusCode: 409, message: 'Artwork preview has expired' });
  }
  return value as PreviewPayload;
}

async function mediaKind(categoryId: string | null) {
  if (!categoryId) return null;
  const [category] = await db.select({ newznabId: schema.categories.newznabId })
    .from(schema.categories)
    .where(eq(schema.categories.id, categoryId))
    .limit(1);
  return nativeTmdbKind(category?.newznabId ?? null);
}

async function previewBytes(kind: ArtworkSlot, path: string) {
  const input = await requestArtworkFromProvider(() => kind === 'poster' ? downloadTmdbPoster(path) : downloadTmdbBackdrop(path));
  const data = await optimizePoster(input, kind);
  if (data.length > MAX_PREVIEW_BYTES) {
    throw createError({ statusCode: 502, message: 'Artwork preview is too large' });
  }
  return data;
}

/** Inspect one external image without returning a remote image URL to the browser. */
export async function previewExternalArtwork(torrent: TorrentForPreview, kind: ArtworkSlot) {
  if (!await tmdbEnabled()) throw createError({ statusCode: 409, message: 'TMDB is not configured' });
  if (!torrent.tmdbId) throw createError({ statusCode: 409, message: 'This release has no TMDB id' });
  const media = await mediaKind(torrent.categoryId);
  if (!media) throw createError({ statusCode: 409, message: 'This release category cannot use TMDB artwork' });
  const holdRevision = await getArtworkHoldRevision(torrent.id, kind);
  const title = await requestArtworkFromProvider(() => findTmdbTitle({ tmdbId: torrent.tmdbId, kind: media, artwork: kind }));
  const path = kind === 'poster' ? title?.posterPath : title?.backdropPath;
  if (!title || !path) throw createError({ statusCode: 404, message: 'No matching artwork on TMDB' });
  const artwork = torrent[kind];
  const expiresAt = Date.now() + PREVIEW_TTL_MS;
  const token = signedToken({
    version: 2,
    torrentId: torrent.id,
    kind,
    tmdbId: torrent.tmdbId,
    categoryId: torrent.categoryId,
    media,
    artwork,
    holdRevision,
    expiresAt,
  });
  await redis.set(previewCacheKey(token), await previewBytes(kind, path), 'EX', PREVIEW_TTL_SECONDS);
  return {
    source: 'tmdb' as const,
    title: title.title,
    media,
    current: artwork,
    enrichmentHeld: holdRevision !== null,
    expiresAt,
    token,
  };
}

/** The browser receives only a short-lived WebP from this tracker. */
export async function previewArtworkImage(torrent: TorrentForPreview, kind: ArtworkSlot, token: unknown) {
  const preview = parseArtworkPreviewToken(token);
  if (preview.torrentId !== torrent.id || preview.kind !== kind) {
    throw createError({ statusCode: 403, message: 'Invalid artwork preview' });
  }
  const data = await redis.getBuffer(previewCacheKey(token as string));
  if (!data) throw createError({ statusCode: 409, message: 'Artwork preview has expired' });
  return data;
}

/**
 * Apply precisely the source that was inspected. The token binds all mutable
 * release fields, and replacePoster checks them again under the row lock.
 */
export async function refreshExternalArtwork(torrent: TorrentForPreview, kind: ArtworkSlot, token: unknown) {
  const preview = parseArtworkPreviewToken(token);
  if (
    preview.torrentId !== torrent.id
    || preview.kind !== kind
    || preview.tmdbId !== torrent.tmdbId
    || preview.categoryId !== torrent.categoryId
    || preview.artwork !== torrent[kind]
  ) {
    throw createError({ statusCode: 409, message: 'Artwork changed since its preview' });
  }
  const data = await redis.getBuffer(previewCacheKey(token as string));
  if (!data) throw createError({ statusCode: 409, message: 'Artwork preview has expired' });
  const name = `${kind}-${randomBytes(8).toString('hex')}.webp`;
  await replacePoster(torrent.id, { name, data }, kind, {
    clearHold: true,
    expected: {
      artwork: preview.artwork,
      categoryId: preview.categoryId,
      tmdbId: preview.tmdbId,
      media: preview.media,
      holdRevision: preview.holdRevision,
    },
  });
  return { [kind]: name, enrichmentHeld: false };
}
