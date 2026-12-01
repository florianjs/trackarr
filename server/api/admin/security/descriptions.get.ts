import { requireAdminSession } from '../../../utils/adminAuth';
import { getDescriptionPolicy } from '../../../utils/settings';

/**
 * GET /api/admin/security/descriptions
 * Links and images to other sites allowed in descriptions
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  return getDescriptionPolicy();
});
