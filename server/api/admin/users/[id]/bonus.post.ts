import { z } from 'zod';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { applyAdminGrant, grantAmountSchema, grantReasonSchema } from '~~/server/utils/adminBonusGrant';
import { uuidSchema, validateBody, validateParam } from '~~/server/utils/schemas';

const grantSchema = z.object({
  amount: grantAmountSchema,
  reason: grantReasonSchema,
});

/**
 * POST /api/admin/users/:id/bonus
 * Grant (positive) or remove (negative) points, logged in the ledger
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const userId = validateParam(event, 'id', uuidSchema);
  const { amount, reason } = await validateBody(event, grantSchema);

  const { success, points } = await applyAdminGrant(event, session.user, userId, amount, reason);
  return { success, points };
});
