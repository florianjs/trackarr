import { requireAdminSession } from '../../../utils/adminAuth';
import { getMissedReleases } from '../../../utils/releaseStatus';

/**
 * GET /api/admin/system/releases
 * Releases newer than this instance, oldest first, with their notes and the
 * manual steps they ask for. Kept apart from /version, which every admin page
 * asks for: notes can be long.
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  return getMissedReleases();
});
