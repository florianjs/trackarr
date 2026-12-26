import { requireAdminSession } from '~~/server/utils/adminAuth';
import { getNoRolePermissions } from '~~/server/utils/settings';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  return getNoRolePermissions();
});
