import { lockRoleRules, refreshMemberRoles } from '~~/server/utils/memberRoles';
import { z } from 'zod';
import { validateBody } from '~~/server/utils/schemas';
import { db } from '~~/server/db';
import { roles, users } from '~~/server/db/schema';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { eq } from 'drizzle-orm';

export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  const id = getRouterParam(event, 'id');
  const body = await validateBody(event, z.object({
    roleId: z.string().min(1).max(64).nullable(), automatic: z.boolean().optional(),
  }));

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'User ID is required',
    });
  }

  const updatedUser = await db.transaction(async tx => {
    await lockRoleRules(tx);
    const { roleId, automatic } = body;
    if (roleId && (automatic || !(await tx.query.roles.findFirst({ where: eq(roles.id, roleId) })))) {
      throw createError({ statusCode: 400, message: 'Invalid role' });
    }
    await tx.update(users).set({ roleId, roleManual: !automatic }).where(eq(users.id, id));
    if (automatic) await refreshMemberRoles(tx, [id]);
    const [row] = await tx.select({ id: users.id, username: users.username, roleId: users.roleId, roleManual: users.roleManual })
      .from(users).where(eq(users.id, id));
    return row;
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
    action: body.automatic ? 'user.role.auto' : updatedUser.roleId ? 'user.role.assign' : 'user.role.unassign',
    targetType: 'user',
    targetId: updatedUser.id,
    summary: body.automatic ? `Enabled automatic roles for ${updatedUser.username}` : updatedUser.roleId
      ? `Gave ${updatedUser.username} the role "${role?.name ?? 'unknown'}"`
      : `Removed the custom role of ${updatedUser.username}`,
    metadata: { roleId: updatedUser.roleId },
  });

  return updatedUser;
});
