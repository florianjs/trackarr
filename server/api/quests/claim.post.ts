import { z } from 'zod';
import { db } from '../../db';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { validateBody } from '../../utils/schemas';
import { evaluateMemberQuests } from '../../utils/quests';

const input = z.object({
  questId: z.string().trim().min(1).max(64),
  // What the board showed: a batch must not go on for another account or period
  memberId: z.string().max(64).optional(),
  periodStart: z.iso.date().optional(),
}).strict();

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const { memberId, ...claim } = await validateBody(event, input);
  if (memberId && memberId !== user.id) throw createError({ statusCode: 409 });
  const result = await db.transaction(tx => evaluateMemberQuests(tx, user.id, Date.now(), claim));
  setHeader(event, 'Cache-Control', 'private, no-store');
  return result;
});
