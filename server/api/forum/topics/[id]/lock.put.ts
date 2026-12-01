import { db } from '~~/server/db';
import { forumTopics } from '~~/server/db/schema';
import { requireModeratorSession } from '~~/server/utils/adminAuth';
import { eq } from 'drizzle-orm';
import { logAdminAction } from '~~/server/utils/adminLog';

export default defineEventHandler(async (event) => {
  const session = await requireModeratorSession(event);
  const id = getRouterParam(event, 'id');
  const body = await readBody(event);

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Topic ID is required',
    });
  }

  const topic = await db
    .update(forumTopics)
    .set({ isLocked: !!body.isLocked })
    .where(eq(forumTopics.id, id))
    .returning();

  if (topic[0]) {
    await logAdminAction(event, session.user, {
      action: 'forum.topic.lock',
      targetType: 'forum_topic',
      targetId: id,
      summary: `${topic[0].isLocked ? 'Locked' : 'Unlocked'} forum topic "${topic[0].title}"`,
    });
  }

  return topic[0];
});
