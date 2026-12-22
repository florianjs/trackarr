import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';

const grantInvitesSchema = z.object({
  userId: z.string().uuid(),
  count: z.number().int().min(1).max(100),
});

export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  const body = await readBody(event);
  const { userId, count } = grantInvitesSchema.parse(body);

  const [user] = await db
    .update(schema.users)
    .set({
      invitesRemaining: sql`${schema.users.invitesRemaining} + ${count}`,
    })
    .where(eq(schema.users.id, userId))
    .returning({ invitesRemaining: schema.users.invitesRemaining, username: schema.users.username });

  if (!user) {
    throw createError({ statusCode: 404, message: 'User not found' });
  }

  await logAdminAction(event, session.user, {
    action: 'invite.grant',
    targetType: 'user',
    targetId: userId,
    summary: `Granted ${count} invite${count === 1 ? '' : 's'} to ${user.username}`,
    metadata: { count, invitesRemaining: user.invitesRemaining },
  });

  return {
    success: true,
    invitesRemaining: user.invitesRemaining,
  };
});
