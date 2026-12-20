import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '~~/server/db';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { applyAdminGrant, grantAmountSchema, grantReasonSchema } from '~~/server/utils/adminBonusGrant';
import { parseGrantTarget } from '~~/server/utils/grantTarget';
import { validateBody } from '~~/server/utils/schemas';

const grantSchema = z.object({
  user: z.string().trim().min(1).max(100),
  amount: grantAmountSchema,
  reason: grantReasonSchema,
});

/**
 * POST /api/admin/bonus/grant
 * Grant (positive) or remove (negative) points to a member named by username
 * (unique, whatever the case) or by user ID
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const { user, amount, reason } = await validateBody(event, grantSchema);

  const target = parseGrantTarget(user);
  if (!target) {
    throw createError({ statusCode: 400, message: 'Enter a username or a user ID' });
  }

  const [member] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(
      target.by === 'id'
        ? eq(schema.users.id, target.id)
        : sql`lower(${schema.users.username}) = lower(${target.username})`
    )
    .limit(1);
  if (!member) {
    throw createError({ statusCode: 404, message: `No member found for "${user}"` });
  }

  return applyAdminGrant(event, session.user, member.id, amount, reason);
});
