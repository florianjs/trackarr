import { randomBytes } from 'crypto';
import { z } from 'zod';
import { animationProviders } from '../../../../shared/utils/animation';
import { downloadAnimationPoster } from '../../../utils/animationPosters';
import { optimizePoster, PosterError } from '../../../utils/poster';
import { readArtwork, replacePoster, requirePosterEditor } from '../../../utils/posterAccess';
import { downloadTmdbPoster, findTmdbTitle } from '../../../utils/tmdb';

const tmdbSchema = z.object({
  source: z.literal('tmdb'),
  // A title picked in the search; else the torrent's own TMDb / IMDb id
  tmdbId: z.number().int().positive().max(2_147_483_647).optional(),
  kind: z.enum(['movie', 'tv']).optional(),
});

const providerSchema = z.union([tmdbSchema, z.object({
  source: z.enum(animationProviders),
  providerId: z.number().int().positive().max(2_147_483_647),
})]);

/**
 * POST /api/torrents/:hash/poster (issue #168)
 * - multipart `image` (PNG, JPEG, WebP, 10 MB max): the uploaded picture
 * - JSON { source: 'tmdb', tmdbId?, kind? }: fetched once from TMDB
 * - JSON { source: 'anilist' | 'tvmaze', providerId }: explicit poster selection
 * In all cases the image is re-encoded (WebP, 500 px) and stored here; the
 * previous poster is deleted. Returns { poster }.
 */
export default defineEventHandler(async (event) => {
  const torrent = await requirePosterEditor(event);

  let input: Uint8Array;
  const type = getHeader(event, 'content-type') ?? '';
  if (type.startsWith('multipart/form-data')) {
    input = await readArtwork(event);
  } else {
    const body = providerSchema.safeParse(await readBody(event));
    if (!body.success) throw createError({ statusCode: 400, message: 'Invalid request' });
    if (body.data.source !== 'tmdb') {
      input = await downloadAnimationPoster(body.data.source, body.data.providerId);
    } else {
      const title = await findTmdbTitle(
        body.data.tmdbId
          ? { tmdbId: body.data.tmdbId, kind: body.data.kind }
          : { tmdbId: torrent.tmdbId, imdbId: torrent.imdbId }
      );
      if (!title?.posterPath) throw createError({ statusCode: 404, message: 'No poster found on TMDB' });
      input = await downloadTmdbPoster(title.posterPath);
    }
  }

  let webp: Buffer;
  try {
    webp = await optimizePoster(input);
  } catch (error) {
    if (error instanceof PosterError) throw createError({ statusCode: 400, message: error.message });
    throw error;
  }

  const name = `poster-${randomBytes(8).toString('hex')}.webp`;
  await replacePoster(torrent, { name, data: webp });
  return { poster: name };
});
