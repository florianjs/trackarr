import { requireAdminSession } from '../../utils/adminAuth';
import { playerSettings } from '../../media/policy';

export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  return playerSettings();
});
