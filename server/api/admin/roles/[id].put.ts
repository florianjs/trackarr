import { lockRoleRules, refreshMemberRoles } from '~~/server/utils/memberRoles';
import { db } from '~~/server/db';
import { roles } from '~~/server/db/schema';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { describeFields, logAdminAction } from '~~/server/utils/adminLog';
import { adminRoleSchema, validateBody } from '~~/server/utils/schemas';
import { eq } from 'drizzle-orm';

export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  const id = getRouterParam(event, 'id');
  const body = await validateBody(event, adminRoleSchema.partial());

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Role ID is required',
    });
  }

  if (!Object.keys(body).length) throw createError({ statusCode: 400, message: 'No fields to update' });
  const updatedRole = await db.transaction(async tx => {
    await lockRoleRules(tx, true);
    const [before] = await tx.select().from(roles).where(eq(roles.id, id));
    if (!before) throw createError({ statusCode: 404, message: 'Role not found' });
    const [row] = await tx.update(roles).set(body).where(eq(roles.id, id)).returning();
    if (row && (before.minUploads !== row.minUploads || before.minGib !== row.minGib || before.priority !== row.priority)) {
      await refreshMemberRoles(tx);
    }
    return row!;
  });

  await logAdminAction(event, session.user, {
    action: 'role.update',
    targetType: 'role',
    targetId: id,
    summary: describeFields(`Updated the role "${updatedRole.name}"`, Object.keys(body).sort()),
    metadata: { ...body },
  });

  return updatedRole;
});
