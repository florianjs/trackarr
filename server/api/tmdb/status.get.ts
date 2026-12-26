import { requireAuthSession } from '../../utils/adminAuth';
import { tmdbEnabled } from '../../utils/tmdb';

/** GET /api/tmdb/status: whether the TMDB poster lookup is available */
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);
  return { enabled: await tmdbEnabled() };
});
