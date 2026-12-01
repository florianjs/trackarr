import { db } from '~~/server/db';
import { roles, users } from '~~/server/db/schema';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { eq } from 'drizzle-orm';

export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  const id = getRouterParam(event, 'id');
  const body = await readBody(event);

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'User ID is required',
    });
  }

  // roleId can be null to remove role
  const roleId = body.roleId || null;

  const [updatedUser] = await db
    .update(users)
    .set({ roleId })
    .where(eq(users.id, id))
    .returning({
      id: users.id,
      username: users.username,
      roleId: users.roleId,
    });

  if (!updatedUser) {
    throw createError({
      statusCode: 404,
      message: 'User not found',
    });
  }

  const [role] = updatedUser.roleId
    ? await db.select({ name: roles.name }).from(roles).where(eq(roles.id, updatedUser.roleId)).limit(1)
    : [];
  await logAdminAction(event, session.user, {
    action: updatedUser.roleId ? 'user.role.assign' : 'user.role.unassign',
    targetType: 'user',
    targetId: updatedUser.id,
    summary: updatedUser.roleId
      ? `Gave ${updatedUser.username} the role "${role?.name ?? 'unknown'}"`
      : `Removed the custom role of ${updatedUser.username}`,
    metadata: { roleId: updatedUser.roleId },
  });

  return updatedUser;
});
