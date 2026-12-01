import { requireAdminSession } from '../../../utils/adminAuth';
import { getReleaseStatus } from '../../../utils/releaseStatus';

/**
 * GET /api/admin/system/version
 * Installed version, latest release, and whether a release this instance is
 * missing fixes security issues (red banner for admins). `?refresh=1` reads
 * GitHub again instead of the cached answer.
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  return getReleaseStatus(getQuery(event).refresh === '1');
});
