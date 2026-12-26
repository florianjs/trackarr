import { requireAdminSession } from '../../../utils/adminAuth';
import { getBonusSettings } from '../../../utils/settings';
import { profileCosmetics } from '../../../utils/cosmetics';

/**
 * GET /api/admin/bonus/settings
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  const [settings, cosmetics] = await Promise.all([getBonusSettings(), profileCosmetics()]);
  return { ...settings, profileCosmetics: cosmetics };
});
