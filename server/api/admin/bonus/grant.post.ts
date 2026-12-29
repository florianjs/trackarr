import { z } from 'zod';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { applyAdminGrant, grantAmountSchema, grantReasonSchema } from '~~/server/utils/adminBonusGrant';
import { findGrantMember } from '~~/server/utils/grantMember';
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

  return applyAdminGrant(event, session.user, await findGrantMember(user), amount, reason);
});
