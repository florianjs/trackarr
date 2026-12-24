import { z } from 'zod';
import { db } from '../../db';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { validateBody } from '../../utils/schemas';
import { evaluateMemberQuests } from '../../utils/quests';

const input = z.object({ questId: z.string().trim().min(1).max(64) }).strict();

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const { questId } = await validateBody(event, input);
  const result = await db.transaction(tx => evaluateMemberQuests(tx, user.id, Date.now(), questId));
  setHeader(event, 'Cache-Control', 'private, no-store');
  return result;
});
