import { db } from '~~/server/db';
import { forumPosts, forumTopics } from '~~/server/db/schema';
import { and, eq, count, ne } from 'drizzle-orm';
import { requireAuthSession } from '~~/server/utils/adminAuth';
import { canDeleteForumContent } from '~~/shared/utils/forum';
import { logAdminAction } from '~~/server/utils/adminLog';

export default defineEventHandler(async (event) => {
  const session = await requireAuthSession(event);

  const id = getRouterParam(event, 'id');
  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Post ID is required',
    });
  }

  const post = await db.query.forumPosts.findFirst({
    where: eq(forumPosts.id, id),
  });

  if (!post) {
    throw createError({
      statusCode: 404,
      message: 'Post not found',
    });
  }

  // Check permissions: Author, Moderator, or Admin
  const isAuthor = post.authorId === session.user.id;
  const isModerator = session.user.isModerator || session.user.isAdmin;

  if (!isAuthor && !isModerator) {
    throw createError({
      statusCode: 403,
      message: 'You do not have permission to delete this post',
    });
  }

  // A locked topic is frozen as it stands: its author cannot remove a post
  // from it, nor the whole topic through its first post. Staff still can.
  const topic = await db.query.forumTopics.findFirst({
    where: eq(forumTopics.id, post.topicId),
    columns: { isLocked: true },
  });
  if (!canDeleteForumContent(session.user, post, { locked: topic?.isLocked })) {
    throw createError({
      statusCode: 403,
      message: 'Cannot delete a post in a locked topic',
    });
  }

  // A staff member removing someone else's post goes to the audit log
  // (written before the deletion: each branch below returns on its own)
  if (!isAuthor) {
    await logAdminAction(event, session.user, {
      action: 'forum.post.delete',
      targetType: 'forum_post',
      targetId: id,
      summary: 'Deleted a forum post',
      metadata: { authorId: post.authorId, topicId: post.topicId },
    });
  }

  // Check if it's the first post of the topic (same order as the topic page)
  const firstPost = await db.query.forumPosts.findFirst({
    where: eq(forumPosts.topicId, post.topicId),
    orderBy: (posts, { asc }) => [asc(posts.createdAt), asc(posts.id)],
  });

  if (firstPost?.id === id) {
    // Deleting the first post removes the whole topic: authors may only do
    // that while nobody else has replied
    if (!isModerator) {
      const [otherReplies] = await db
        .select({ value: count() })
        .from(forumPosts)
        .where(
          and(eq(forumPosts.topicId, post.topicId), ne(forumPosts.authorId, session.user.id))
        );
      if (otherReplies!.value > 0) {
        throw createError({
          statusCode: 403,
          message: 'Cannot delete a topic that has replies from other users',
        });
      }
    }

    // If it's the first post, delete the whole topic
    await db.delete(forumTopics).where(eq(forumTopics.id, post.topicId));
    return { message: 'Topic deleted (first post removed)' };
  }

  // Check if it's the only post in the topic (fallback, though firstPost check covers it)
  const postCount = await db
    .select({ value: count() })
    .from(forumPosts)
    .where(eq(forumPosts.topicId, post.topicId));

  if (postCount[0]!.value <= 1) {
    await db.delete(forumTopics).where(eq(forumTopics.id, post.topicId));
    return { message: 'Topic deleted as it was the last post' };
  }

  await db.delete(forumPosts).where(eq(forumPosts.id, id));

  return { message: 'Post deleted' };
});
