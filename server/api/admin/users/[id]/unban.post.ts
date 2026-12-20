import { eq } from 'drizzle-orm';
import { db } from '~~/server/db';
import { users, bannedIps } from '~~/server/db/schema';
import { requireModeratorSession } from '~~/server/utils/adminAuth';
import { validateParam, uuidSchema } from '~~/server/utils/schemas';
import { invalidateTrackerUsers } from '~~/server/tracker/client';
import { invalidateBannedIps } from '~~/server/utils/bannedIps';
import { logAdminAction } from '~~/server/utils/adminLog';

export default defineEventHandler(async (event) => {
  const session = await requireModeratorSession(event);
  const userId = validateParam(event, 'id', uuidSchema);

  // Get user to find their IP
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
  });

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found',
    });
  }

  // Moderators can only act on regular users
  if ((user.isModerator || user.isAdmin) && !session.user.isAdmin) {
    throw createError({
      statusCode: 403,
      message: 'Only admins can unban moderators',
    });
  }

  // Update user status and remove the address ban recorded at ban time.
  // Fall back to lastIp for bans created before banned_ip existed. Lock the
  // row so a concurrent ban's record is seen and not left behind.
  const { bannedIp } = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ bannedIp: users.bannedIp, lastIp: users.lastIp })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (!locked) {
      throw createError({
        statusCode: 404,
        message: 'User not found',
      });
    }

    const bannedIp = locked.bannedIp ?? locked.lastIp ?? null;
    await tx
      .update(users)
      .set({ isBanned: false, bannedIp: null })
      .where(eq(users.id, userId));

    if (bannedIp) {
      await tx.delete(bannedIps).where(eq(bannedIps.ip, bannedIp));
    }
    return { bannedIp };
  });

  // Tracker caches the row for a few seconds
  invalidateTrackerUsers();
  invalidateBannedIps();

  await logAdminAction(event, session.user, {
    action: 'user.unban',
    targetType: 'user',
    targetId: user.id,
    summary: `Unbanned ${user.username}${bannedIp ? ' and their last IP address' : ''}`,
    metadata: { ipUnbanned: Boolean(bannedIp) },
  });

  return { success: true };
});
