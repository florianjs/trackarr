import { getAppearance } from '../../utils/settings';
import { requireAuthSession } from '../../utils/adminAuth';
import { latestPosters, withSwarm } from '../../utils/homePosters';

/**
 * GET /api/posters/latest (issue #168)
 * Latest approved torrents that have a poster or banner, for the home page slider.
 */
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);
  const { home } = await getAppearance();
  const include = getQuery(event).include;
  const selected = typeof include === 'string' && /^[a-f0-9]{40}$/.test(include)
    ? include : home.source === 'manual' ? home.bannerHash : undefined;
  const rows = await latestPosters(selected);
  return getQuery(event).swarm === '1' ? withSwarm(rows) : rows;
});
