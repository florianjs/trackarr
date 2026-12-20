import { z } from 'zod';
import { db } from '~~/server/db';
import { users } from '~~/server/db/schema';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { validateBody, validateParam, uuidSchema } from '~~/server/utils/schemas';
import { describeRoleChange, logAdminAction } from '~~/server/utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '~~/server/utils/alerts';
import { getClientIP } from '~~/server/utils/rateLimit';
import { and, count, eq, ne, sql } from 'drizzle-orm';
import { invalidateTrackerUsers } from '~~/server/tracker/client';

const roleSchema = z.object({
  isAdmin: z.boolean(),
  isModerator: z.boolean(),
});

/** Advisory lock: one role change at a time (see the last-admin check) */
const ROLE_LOCK_ID = 7_202_613;

export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const id = validateParam(event, 'id', uuidSchema);
  const body = await validateBody(event, roleSchema);

  const { before, updated } = await db.transaction(async (tx) => {
    // The check and the update as one step: two admins demoting each other
    // at the same time would otherwise both see "another admin remains"
    await tx.execute(sql`select pg_advisory_xact_lock(${ROLE_LOCK_ID})`);

    const [current] = await tx
      .select({ username: users.username, isAdmin: users.isAdmin, isModerator: users.isModerator })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    if (!current) {
      throw createError({
        statusCode: 404,
        message: 'User not found',
      });
    }

    if (current.isAdmin && !body.isAdmin && current.username.toLowerCase() === 'admin') {
      throw createError({ statusCode: 409, message: 'Rename the admin account before removing admin access' });
    }

    // Never leave the instance without an admin able to sign in
    if (!body.isAdmin) {
      const [others] = await tx
        .select({ count: count() })
        .from(users)
        .where(and(eq(users.isAdmin, true), eq(users.isBanned, false), ne(users.id, id)));

      if (others!.count === 0) {
        throw createError({
          statusCode: 400,
          message: 'Cannot remove the last admin',
        });
      }
    }

    const [row] = await tx
      .update(users)
      .set({
        isAdmin: body.isAdmin,
        isModerator: body.isModerator,
      })
      .where(eq(users.id, id))
      .returning({
        id: users.id,
        username: users.username,
        isAdmin: users.isAdmin,
        isModerator: users.isModerator,
      });

    return { before: current, updated: row! };
  });

  // Tracker caches the row for a few seconds
  invalidateTrackerUsers();

  const after = { isAdmin: updated.isAdmin, isModerator: updated.isModerator };
  await logAdminAction(event, session.user, {
    action: 'user.role',
    targetType: 'user',
    targetId: id,
    summary: describeRoleChange(updated.username, before, after),
    metadata: {
      before: { isAdmin: before.isAdmin, isModerator: before.isModerator },
      after,
    },
  });
  if (updated.isAdmin && !before.isAdmin) {
    void sendSecurityAlert(
      SecurityAlertType.ADMIN_GRANTED,
      {
        title: 'New admin',
        description: `${session.user.username} made ${updated.username} an admin`,
        ip: getClientIP(event),
        details: { userId: id, username: updated.username, by: session.user.username },
      },
      `admin:${id}`
    ).catch(() => {});
  }

  return updated;
});
