import { eq } from 'drizzle-orm';
import { db } from '../../../db';
import { quests } from '../../../db/schema';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';

export default defineEventHandler(async event => {
  await rateLimit(event, RATE_LIMITS.admin);
  const session = await requireAdminSession(event);
  const id = getRouterParam(event, 'id');
  if (!id) throw createError({ statusCode: 400 });
  const [deleted] = await db.delete(quests).where(eq(quests.id, id)).returning();
  if (!deleted) throw createError({ statusCode: 404 });
  await logAdminAction(event, session.user, {
    action: 'quest.delete', targetType: 'quest', targetId: id,
    summary: 'Deleted quest ' + deleted.name,
  });
  return { success: true };
});
