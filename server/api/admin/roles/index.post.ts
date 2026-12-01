import { db } from '~~/server/db';
import { roles } from '~~/server/db/schema';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { adminRoleSchema, validateBody } from '~~/server/utils/schemas';
import { randomUUID } from 'crypto';

export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  const body = await validateBody(event, adminRoleSchema);

  const id = randomUUID();

  const [newRole] = await db
    .insert(roles)
    .values({
      id,
      name: body.name,
      color: body.color ?? '#6b7280',
      canUploadWithoutModeration: body.canUploadWithoutModeration ?? false,
    })
    .returning();

  await logAdminAction(event, session.user, {
    action: 'role.create',
    targetType: 'role',
    targetId: id,
    summary: `Created the role "${body.name}"`,
    metadata: { canUploadWithoutModeration: newRole?.canUploadWithoutModeration ?? false },
  });

  return newRole;
});
