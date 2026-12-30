import { db } from '~~/server/db';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { getDefaultRoleId } from '~~/server/utils/memberRoles';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  return { roleId: await getDefaultRoleId(db) };
});
