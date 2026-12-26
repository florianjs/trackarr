import { z } from 'zod';
import { requireUploader } from '../../utils/uploaderAuth';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { searchTmdb, tmdbEnabled } from '../../utils/tmdb';

const querySchema = z.object({
  q: z.string().trim().min(1).max(200),
  language: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).optional(),
});

/**
 * GET /api/tmdb/search?q= (issue #168)
 * Titles, years, synopses and ids: no TMDB image URL reaches the browser.
 */
export default defineEventHandler(async (event) => {
  await rateLimit(event, RATE_LIMITS.public);
  await requireUploader(event);
  if (!await tmdbEnabled()) throw createError({ statusCode: 404, message: 'TMDB is not configured' });

  const query = querySchema.safeParse(getQuery(event));
  if (!query.success) throw createError({ statusCode: 400, message: 'Invalid search' });

  const results = await searchTmdb(query.data.q, query.data.language ?? 'en-US');
  return results.map(({ posterPath, ...r }) => ({ ...r, hasPoster: posterPath !== null }));
});
