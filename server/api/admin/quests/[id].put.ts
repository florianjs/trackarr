import { and, eq } from 'drizzle-orm';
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
  const id = getRouterParam(event, 'id');
  if (!id) throw createError({ statusCode: 400 });
  const input = await validateBody(event, questInputSchema);
  const updated = await db.transaction(async tx => {
    await lockQuestRewards(tx);
    const [current] = await tx.select().from(quests).where(eq(quests.id, id)).for('update');
    if (!current) throw createError({ statusCode: 404 });
    await assertEnabledQuestCap(tx, input.cadence, input.enabled, id);
    await validateRewardAssignments(tx, { quest: { ...input, id } });
    const [row] = await tx.update(quests).set({ ...input, updatedAt: new Date() })
      .where(and(eq(quests.id, id))).returning();
    return row!;
  });
  await logAdminAction(event, session.user, {
    action: 'quest.update', targetType: 'quest', targetId: id,
    summary: 'Updated quest ' + updated.name, metadata: { cadence: updated.cadence, enabled: updated.enabled },
  });
  return updated;
});
