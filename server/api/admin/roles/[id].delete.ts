import { db } from '~~/server/db';
import { roles, users } from '~~/server/db/schema';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { eq } from 'drizzle-orm';

export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  const id = getRouterParam(event, 'id');

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Role ID is required',
    });
  }

  // First, remove role from all users that have it
  await db.update(users).set({ roleId: null }).where(eq(users.roleId, id));

  // Then delete the role
  const [deletedRole] = await db
    .delete(roles)
    .where(eq(roles.id, id))
    .returning();

  if (!deletedRole) {
    throw createError({
      statusCode: 404,
      message: 'Role not found',
    });
  }

  await logAdminAction(event, session.user, {
    action: 'role.delete',
    targetType: 'role',
    targetId: id,
    summary: `Deleted the role "${deletedRole.name}" and removed it from its members`,
  });

  return { success: true, deleted: deletedRole };
});
