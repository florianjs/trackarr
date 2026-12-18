import { randomBytes } from 'crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../../../db';
import { deletePosters, optimizePoster, PosterError, POSTER_MAX_INPUT_BYTES } from '../../../utils/poster';
import { requirePosterEditor } from '../../../utils/posterAccess';
import { downloadTmdbPoster, findTmdbTitle } from '../../../utils/tmdb';
import { saveUpload } from '../../../utils/uploads';

const tmdbSchema = z.object({
  source: z.literal('tmdb'),
  // A title picked in the search; else the torrent's own TMDb / IMDb id
  tmdbId: z.number().int().positive().max(2_147_483_647).optional(),
  kind: z.enum(['movie', 'tv']).optional(),
});

/**
 * POST /api/torrents/:hash/poster (issue #168)
 * - multipart `image` (PNG, JPEG, WebP, 10 MB max): the uploaded picture
 * - JSON { source: 'tmdb', tmdbId?, kind? }: fetched once from TMDB
 * Either way the image is re-encoded (WebP, 500 px) and stored here; the
 * previous poster is deleted. Returns { poster }.
 */
export default defineEventHandler(async (event) => {
  const torrent = await requirePosterEditor(event);

  let input: Uint8Array;
  const type = getHeader(event, 'content-type') ?? '';
  if (type.startsWith('multipart/form-data')) {
    const length = Number(getHeader(event, 'content-length') || 0);
    if (!length) throw createError({ statusCode: 411, message: 'Content-Length required' });
    if (length > POSTER_MAX_INPUT_BYTES + 64 * 1024) {
      throw createError({ statusCode: 413, message: 'Image too large (max 10MB)' });
    }
    const file = (await readMultipartFormData(event))?.find((f) => f.name === 'image');
    if (!file?.data?.length) throw createError({ statusCode: 400, message: 'No image uploaded' });
    input = file.data;
  } else {
    const body = tmdbSchema.safeParse(await readBody(event));
    if (!body.success) throw createError({ statusCode: 400, message: 'Invalid request' });
    const title = await findTmdbTitle(
      body.data.tmdbId
        ? { tmdbId: body.data.tmdbId, kind: body.data.kind }
        : { tmdbId: torrent.tmdbId, imdbId: torrent.imdbId }
    );
    if (!title?.posterPath) throw createError({ statusCode: 404, message: 'No poster found on TMDB' });
    input = await downloadTmdbPoster(title.posterPath);
  }

  let webp: Buffer;
  try {
    webp = await optimizePoster(input);
  } catch (error) {
    if (error instanceof PosterError) throw createError({ statusCode: 400, message: error.message });
    throw error;
  }

  const name = `poster-${randomBytes(8).toString('hex')}.webp`;
  await saveUpload(name, webp);
  await db.update(schema.torrents).set({ poster: name }).where(eq(schema.torrents.id, torrent.id));
  await deletePosters([torrent.poster]);

  return { poster: name };
});
