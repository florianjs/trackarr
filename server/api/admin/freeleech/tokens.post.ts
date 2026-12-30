import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { grantReasonSchema } from '../../../utils/adminBonusGrant';
import { grantTokens, grantTokensToAll, tokenAmountSchema } from '../../../utils/adminTokenGrant';
import { findGrantMember } from '../../../utils/grantMember';
import { validateBody } from '../../../utils/schemas';

const input = z.discriminatedUnion('to', [
  z.object({ to: z.literal('member'), user: z.string().trim().min(1).max(100), amount: tokenAmountSchema, reason: grantReasonSchema }),
  z.object({ to: z.literal('all'), amount: tokenAmountSchema.min(1), reason: grantReasonSchema }),
]);

/**
 * POST /api/admin/freeleech/tokens
 * Give tokens to every active member, or give (positive) or remove (negative)
 * them for one member named by username or user ID
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const body = await validateBody(event, input);
  if (body.to === 'all') return grantTokensToAll(event, session.user, body.amount, body.reason);
  return grantTokens(event, session.user, await findGrantMember(body.user), body.amount, body.reason);
});
