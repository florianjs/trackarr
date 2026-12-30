import sharp from 'sharp';
import { detectImage } from '../../shared/utils/imageType';

/**
 * Torrent posters (issue #168). Whatever the source (upload or TMDB), the
 * image is re-encoded here before it is stored: a small WebP without
 * metadata, served from this site only.
 */

export const POSTER_MAX_INPUT_BYTES = 10 * 1024 * 1024;
export const POSTER_WIDTH = 500;
const POSTER_MAX_HEIGHT = 900;
const POSTER_QUALITY = 75;
// Decompression bombs: refuse images above ~50 megapixels before decoding
const MAX_INPUT_PIXELS = 50_000_000;

export const POSTER_NAME_RE = /^poster-[a-f0-9]{16}\.webp$/;

export const BANNER_NAME_RE = /^banner-[a-f0-9]{16}\.webp$/;

export class PosterError extends Error {}

/**
 * PNG, JPEG or WebP in, WebP out: at most 500 px wide for posters or 2400 for banners (never enlarged),
 * EXIF orientation applied, metadata (GPS, camera...) dropped. Only the
 * first frame of an animated image is kept.
 */
export async function optimizePoster(input: Uint8Array, kind: 'poster' | 'banner' = 'poster'): Promise<Buffer> {
  if (input.length > POSTER_MAX_INPUT_BYTES) throw new PosterError('Image too large (max 10MB)');
  const type = detectImage(input);
  if (!type || type.kind === 'gif') throw new PosterError('Invalid image. Allowed: PNG, JPEG, WebP');

  try {
    return await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, animated: false })
      .rotate()
      .resize({ width: kind === 'banner' ? 2400 : POSTER_WIDTH, height: kind === 'banner' ? 1350 : POSTER_MAX_HEIGHT, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: kind === 'banner' ? 86 : POSTER_QUALITY, effort: 5 })
      .toBuffer();
  } catch {
    throw new PosterError('Invalid image');
  }
}

/** Remove the poster files of deleted torrents; failures only leave an orphan file */
export async function deletePosters(names: (string | null | undefined)[]): Promise<void> {
  const { deleteUpload } = await import('./uploads');
  for (const name of names) {
    if (!name || (!POSTER_NAME_RE.test(name) && !BANNER_NAME_RE.test(name))) continue;
    await deleteUpload(name).catch(() => {});
  }
}

// Many episodes in one batch share a series. Reuse the optimized bytes
// briefly, but give each torrent its own upload so removal stays independent.
const batchPosters = new Map<string, { expires: number; data: Buffer }>();

export async function cachedBatchPoster(key: string, load: () => Promise<Uint8Array | null>) {
  const cached = batchPosters.get(key);
  if (cached && cached.expires > Date.now()) return cached.data;
  const bytes = await load();
  if (!bytes) return null;
  const data = await optimizePoster(bytes);
  if (data.length <= 512 * 1024) {
    if (batchPosters.size >= 16) batchPosters.delete(batchPosters.keys().next().value!);
    batchPosters.set(key, { data, expires: Date.now() + 10 * 60_000 });
  }
  return data;
}
