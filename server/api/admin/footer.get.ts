import { requireAdminSession } from '../../utils/adminAuth';
import { getFooterIconSize, getFooterLinks, getFooterTagline } from '../../utils/settings';

/**
 * GET /api/admin/footer
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  const [links, tagline, iconSize] = await Promise.all([
    getFooterLinks(),
    getFooterTagline(),
    getFooterIconSize(),
  ]);
  return { links, tagline, iconSize };
});
