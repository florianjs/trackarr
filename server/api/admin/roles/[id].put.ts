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

  const updateData: Partial<typeof roles.$inferInsert> = {};

  if (body.name !== undefined) {
    updateData.name = body.name;
  }
  if (body.color !== undefined) {
    updateData.color = body.color;
  }
  if (body.canUploadWithoutModeration !== undefined) {
    updateData.canUploadWithoutModeration = body.canUploadWithoutModeration;
  }

  if (Object.keys(updateData).length === 0) {
    throw createError({
      statusCode: 400,
      message: 'No fields to update',
    });
  }

  const [updatedRole] = await db
    .update(roles)
    .set(updateData)
    .where(eq(roles.id, id))
    .returning();

  if (!updatedRole) {
    throw createError({
      statusCode: 404,
      message: 'Role not found',
    });
  }

  await logAdminAction(event, session.user, {
    action: 'role.update',
    targetType: 'role',
    targetId: id,
    summary: describeFields(`Updated the role "${updatedRole.name}"`, Object.keys(updateData).sort()),
    metadata: { canUploadWithoutModeration: updatedRole.canUploadWithoutModeration },
  });

  return updatedRole;
});
