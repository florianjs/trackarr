import { eq } from 'drizzle-orm';
import { db, schema } from '~~/server/db';
import { requireModeratorSession } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { uuidSchema, validateParam } from '~~/server/utils/schemas';

/**
 * DELETE /api/mod/shoutbox/mutes/:userId
 * Lift a shoutbox mute
 */
export default defineEventHandler(async (event) => {
  const session = await requireModeratorSession(event);
  const userId = validateParam(event, 'userId', uuidSchema);
  const deleted = await db
    .delete(schema.shoutMutes)
    .where(eq(schema.shoutMutes.userId, userId))
    .returning({ userId: schema.shoutMutes.userId });

  if (deleted.length > 0) {
    const [member] = await db
      .select({ username: schema.users.username })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1);
    await logAdminAction(event, session.user, {
      action: 'shoutbox.unmute',
      targetType: 'user',
      targetId: userId,
      summary: `Lifted the shoutbox mute of ${member?.username ?? 'a member'}`,
    });
  }

  return { ok: true };
});
