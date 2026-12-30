import { requireAuthSession } from '../../utils/adminAuth';
import { getArtworkEnrichmentSettings } from '../../utils/settings';
import { tmdbEnabled } from '../../utils/tmdb';

/** GET /api/tmdb/status: keep enabled specific to TMDB for existing clients */
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);
  const [enabled, { anilist, tvmaze }] = await Promise.all([tmdbEnabled(), getArtworkEnrichmentSettings()]);
  return { enabled, anilist, tvmaze };
});
