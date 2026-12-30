import { lockRoleRules, refreshMemberRoles } from '~~/server/utils/memberRoles';
import { db } from '~~/server/db';
import { roles, settings, torrents, users } from '~~/server/db/schema';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { SETTINGS_KEYS } from '~~/server/utils/settings';
import { and, eq, sql } from 'drizzle-orm';

export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  const id = getRouterParam(event, 'id');

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Role ID is required',
    });
  }

  const deletedRole = await db.transaction(async tx => {
    await lockRoleRules(tx, true);
    const [row] = await tx.delete(roles).where(eq(roles.id, id)).returning();
    if (!row) throw createError({ statusCode: 404, message: 'Role not found' });
    await tx.update(users).set({ roleId: null }).where(eq(users.roleId, id));
    await tx.update(users).set({ defaultRoleId: null }).where(eq(users.defaultRoleId, id));
    await tx.delete(settings).where(and(eq(settings.key, SETTINGS_KEYS.DEFAULT_ROLE), eq(settings.value, id)));
    await tx.update(torrents)
      .set({ downloadRoleIds: sql`array_remove(${torrents.downloadRoleIds}, ${id})` })
      .where(sql`${id} = any(${torrents.downloadRoleIds})`);
    if (row.minUploads) await refreshMemberRoles(tx);
    return row;
  });

  await logAdminAction(event, session.user, {
    action: 'role.delete',
    targetType: 'role',
    targetId: id,
    summary: `Deleted the role "${deletedRole.name}" and removed it from its members`,
  });

  return { success: true, deleted: deletedRole };
});
