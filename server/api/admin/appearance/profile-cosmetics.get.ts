import { requireAdminSession } from '../../../utils/adminAuth';
import { profileCosmetics } from '../../../utils/cosmetics';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  return profileCosmetics();
});
