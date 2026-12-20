import { getPublicStats } from '../../utils/publicStats';

/**
 * GET /api/stats/public
 * Header activity (catalogue cached 5 minutes, tracker counters read separately)
 */
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);
  return getPublicStats();
});
