import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '~~/server/db';
import { roles } from '~~/server/db/schema';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { lockRoleRules } from '~~/server/utils/memberRoles';
import { validateBody } from '~~/server/utils/schemas';
import { SETTINGS_KEYS, forgetSetting, setSetting } from '~~/server/utils/settings';

const schema = z.object({ roleId: z.string().min(1).max(64).nullable() });

/** Role given to accounts created from now on; existing members keep theirs. */
export default defineEventHandler(async event => {
  const session = await requireAdminSession(event);
  const { roleId } = await validateBody(event, schema);
  const role = await db.transaction(async tx => {
    // Against a concurrent deletion of the role
    await lockRoleRules(tx);
    const found = roleId ? await tx.query.roles.findFirst({ where: eq(roles.id, roleId) }) : undefined;
    if (roleId && !found) throw createError({ statusCode: 400, message: 'Invalid role' });
    await setSetting(SETTINGS_KEYS.DEFAULT_ROLE, roleId ?? '', tx);
    return found;
  });
  forgetSetting(SETTINGS_KEYS.DEFAULT_ROLE);
  await logAdminAction(event, session.user, {
    action: 'roles.default.update',
    targetType: 'settings',
    summary: role ? `New members now get the role "${role.name}"` : 'New members no longer get a role',
    metadata: { roleId },
  });
  return { roleId };
});
