import { randomUUID } from 'node:crypto';
import { db } from '../../../db';
import { quests } from '../../../db/schema';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';
import { assertEnabledQuestCap, lockQuestRewards, questInputSchema, validateRewardAssignments } from '../../../utils/quests';

export default defineEventHandler(async event => {
  await rateLimit(event, RATE_LIMITS.admin);
  const session = await requireAdminSession(event);
  const input = await validateBody(event, questInputSchema);
  const created = await db.transaction(async tx => {
    await lockQuestRewards(tx);
    await assertEnabledQuestCap(tx, input.cadence, input.enabled);
    await validateRewardAssignments(tx, { quest: input });
    const [row] = await tx.insert(quests).values({ ...input, id: randomUUID(), updatedAt: new Date() }).returning();
    return row!;
  });
  await logAdminAction(event, session.user, {
    action: 'quest.create', targetType: 'quest', targetId: created.id,
    summary: 'Created quest ' + created.name, metadata: { cadence: created.cadence, metric: created.metric },
  });
  return created;
});
