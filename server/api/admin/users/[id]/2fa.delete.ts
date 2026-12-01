import { eq } from 'drizzle-orm';
import { db, schema } from '~~/server/db';
import { bumpedSessionVersion } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { requireModerationTarget } from '~~/server/utils/userModeration';

/**
 * DELETE /api/admin/users/:id/2fa
 * Reset a member's two-factor authentication: they lost their authenticator
 * and their recovery codes, and there is no e-mail to prove who they are, so
 * an admin vouches for them. Their password then signs in alone until they
 * set two-factor up again. Signs them out everywhere: whoever asked may not
 * be the only one holding a session.
 */
export default defineEventHandler(async (event) => {
  const { session, target } = await requireModerationTarget(event, 'edit');

  if (!target.totpEnabled) {
    throw createError({
      statusCode: 409,
      message: 'This member does not use two-factor authentication',
    });
  }

  await db
    .update(schema.users)
    .set({
      totpSecret: null,
      totpEnabled: false,
      totpLastStep: 0,
      totpRecoveryCodes: [],
      sessionVersion: bumpedSessionVersion(),
    })
    .where(eq(schema.users.id, target.id));

  await logAdminAction(event, session.user, {
    action: 'user.two_factor.reset',
    targetType: 'user',
    targetId: target.id,
    summary: `Reset the two-factor authentication of ${target.username}`,
  });

  return { success: true };
});
