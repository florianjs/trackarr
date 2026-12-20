import { lockRoleRules, refreshMemberRoles } from '~~/server/utils/memberRoles';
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

  const newRole = await db.transaction(async tx => {
    await lockRoleRules(tx, true);
    const [row] = await tx.insert(roles).values({ id, ...body }).returning();
    if (row?.minUploads) await refreshMemberRoles(tx);
    return row;
  });

  await logAdminAction(event, session.user, {
    action: 'role.create',
    targetType: 'role',
    targetId: id,
    summary: `Created the role "${body.name}"`,
    metadata: { ...body },
  });

  return newRole;
});
