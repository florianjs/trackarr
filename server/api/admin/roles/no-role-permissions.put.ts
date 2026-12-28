import { z } from 'zod';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { validateBody } from '~~/server/utils/schemas';
import { setNoRolePermissions } from '~~/server/utils/settings';
import type { NoRolePermission } from '~~/shared/utils/noRolePermissions';

const schema = z.object({
  canUpload: z.boolean(),
  canCreateTopics: z.boolean(),
  canReply: z.boolean(),
  canComment: z.boolean(),
  canCreateBounties: z.boolean(),
  canInvite: z.boolean(),
  canWatch: z.boolean(),
} satisfies Record<NoRolePermission, z.ZodBoolean>);

export default defineEventHandler(async event => {
  const session = await requireAdminSession(event);
  const permissions = await validateBody(event, schema);
  await setNoRolePermissions(permissions);
  await logAdminAction(event, session.user, {
    action: 'roles.no_role_permissions.update',
    targetType: 'settings',
    summary: 'Updated permissions for members without a role',
    metadata: permissions,
  });
  return permissions;
});
