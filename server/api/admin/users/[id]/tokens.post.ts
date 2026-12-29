import { z } from 'zod';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { grantReasonSchema } from '~~/server/utils/adminBonusGrant';
import { grantTokens, tokenAmountSchema } from '~~/server/utils/adminTokenGrant';
import { uuidSchema, validateBody, validateParam } from '~~/server/utils/schemas';

const input = z.object({ amount: tokenAmountSchema, reason: grantReasonSchema });

/**
 * POST /api/admin/users/:id/tokens
 * Give (positive) or remove (negative) freeleech tokens
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const userId = validateParam(event, 'id', uuidSchema);
  const { amount, reason } = await validateBody(event, input);
  return grantTokens(event, session.user, userId, amount, reason);
});
