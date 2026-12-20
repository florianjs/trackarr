import { eq } from 'drizzle-orm';
import { db } from '~~/server/db';
import { users, bannedIps } from '~~/server/db/schema';
import { bumpedSessionVersion, requireModeratorSession } from '~~/server/utils/adminAuth';
import {
  validateBody,
  validateParam,
  adminBanSchema,
  uuidSchema,
} from '~~/server/utils/schemas';
import { invalidateTrackerUsers } from '~~/server/tracker/client';
import { invalidateBannedIps } from '~~/server/utils/bannedIps';
import { shouldStoreLastLoginIp } from '~~/server/utils/crypto';
import { logAdminAction } from '~~/server/utils/adminLog';

export default defineEventHandler(async (event) => {
  const session = await requireModeratorSession(event);

  // Validate user ID parameter
  const userId = validateParam(event, 'id', uuidSchema);

  // Validate request body
  const body = await validateBody(event, adminBanSchema);
  const reason = body.reason || 'Banned by admin';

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

  if (user.isAdmin) {
    throw createError({
      statusCode: 403,
      message: 'Cannot ban an admin',
    });
  }

  if (user.id === session.user.id) {
    throw createError({
      statusCode: 400,
      message: 'Cannot ban yourself',
    });
  }

  // Moderators can only act on regular users
  if (user.isModerator && !session.user.isAdmin) {
    throw createError({
      statusCode: 403,
      message: 'Only admins can ban moderators',
    });
  }

  // Update user status; the version bump keeps their open sessions revoked
  // even if they are unbanned later. While storing is opted out, do not create
  // or update an address ban; keep the record of one made earlier. Lock the
  // row so a concurrent sign-in or unban sees the same record and address.
  const { ipToBan } = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ lastIp: users.lastIp, bannedIp: users.bannedIp })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (!locked) {
      throw createError({
        statusCode: 404,
        message: 'User not found',
      });
    }

    const ipToBan = shouldStoreLastLoginIp() ? locked.lastIp : null;
    const recordedBannedIp = ipToBan ?? locked.bannedIp ?? null;
    await tx
      .update(users)
      .set({
        isBanned: true,
        bannedIp: recordedBannedIp,
        sessionVersion: bumpedSessionVersion(),
      })
      .where(eq(users.id, userId));

    // Ban their IP if available and allowed
    if (ipToBan) {
      await tx
        .insert(bannedIps)
        .values({
          ip: ipToBan,
          reason: `Banned user: ${user.username}. Reason: ${reason}`,
        })
        .onConflictDoUpdate({
          target: bannedIps.ip,
          set: { reason: `Banned user: ${user.username}. Reason: ${reason}` },
        });
    }
    return { ipToBan };
  });

  // Tracker caches the row for a few seconds
  invalidateTrackerUsers();
  invalidateBannedIps();

  await logAdminAction(event, session.user, {
    action: 'user.ban',
    targetType: 'user',
    targetId: user.id,
    summary: `Banned ${user.username}${ipToBan ? ' and their last IP address' : ''}`,
    metadata: { reason, ipBanned: Boolean(ipToBan) },
  });

  return { success: true };
});
