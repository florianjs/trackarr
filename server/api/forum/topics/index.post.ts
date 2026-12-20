import { requireRolePermission } from '~~/server/utils/memberRoles';
import { db } from '~~/server/db';
import { rateLimit, RATE_LIMITS } from '~~/server/utils/rateLimit';
import { forumTopics, forumPosts } from '~~/server/db/schema';
import { v4 as uuidv4 } from 'uuid';
import { validateBody, forumTopicSchema } from '~~/server/utils/schemas';
import { filterPublicText } from '~~/server/utils/slurFilter';

export default defineEventHandler(async (event) => {
  const session = await requireAuthSession(event);
  await requireRolePermission(session.user, 'canCreateTopics');
  await rateLimit(event, RATE_LIMITS.mutation);

  // Validate request body with Zod
  const body = await validateBody(event, forumTopicSchema);

  const title = await filterPublicText(body.title);
  const content = await filterPublicText(body.content);
  const topicId = uuidv4();
  const postId = uuidv4();

  return await db.transaction(async (tx) => {
    const topic = await tx
      .insert(forumTopics)
      .values({
        id: topicId,
        categoryId: body.categoryId,
        authorId: session.user.id,
        title,
      })
      .returning();

    await tx.insert(forumPosts).values({
      id: postId,
      topicId: topicId,
      authorId: session.user.id,
      content,
    });

    return topic[0];
  });
});
