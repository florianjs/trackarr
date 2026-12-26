import { db } from '~~/server/db';
import { forumCategories, forumTopics, forumPosts } from '~~/server/db/schema';
import { eq, desc, sql, count, inArray } from 'drizzle-orm';
import { validateQuery } from '~~/server/utils/schemas';
import {
  EXCERPT_SOURCE_LENGTH,
  forumPageSchema,
  paginationOf,
  postExcerpt,
} from '~~/shared/utils/forum';

// Compiled once, never their rows
const categoryQuery = db.query.forumCategories.findFirst({
  where: eq(forumCategories.id, sql.placeholder('id')),
}).prepare('forum_category');
const topicsQuery = db.query.forumTopics.findMany({
  where: eq(forumTopics.categoryId, sql.placeholder('id')),
  // The id keeps pages stable when two topics share a timestamp
  orderBy: [desc(forumTopics.isPinned), desc(forumTopics.updatedAt), desc(forumTopics.id)],
  limit: sql.placeholder('limit'),
  offset: sql.placeholder('offset'),
  with: {
    author: {
      columns: {
        id: true,
        username: true,
        avatarUrl: true,
      },
    },
  },
}).prepare('forum_category_topics');

/**
 * GET /api/forum/categories/:id?page=&limit=
 * A category and one page of its topics (pinned first, then most recently
 * active), each with its reply count and an excerpt of its last post
 */
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);

  const id = getRouterParam(event, 'id');
  const { page, limit } = validateQuery(event, forumPageSchema);

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Category ID is required',
    });
  }

  const category = await categoryQuery.execute({ id });

  if (!category) {
    throw createError({
      statusCode: 404,
      message: 'Category not found',
    });
  }

  const [topics, [total]] = await Promise.all([
    topicsQuery.execute({ id, limit, offset: (page - 1) * limit }),
    db.select({ value: count() }).from(forumTopics).where(eq(forumTopics.categoryId, id)),
  ]);

  const topicIds = topics.map((t) => t.id);

  const hasTopics = topicIds.length > 0;

  const [postCounts, lastPosts] = await Promise.all([
    // Replies per topic (posts - 1, since the first post is the topic itself)
    hasTopics
      ? db
          .select({
            topicId: forumPosts.topicId,
            count: count(),
          })
          .from(forumPosts)
          .where(inArray(forumPosts.topicId, topicIds))
          .groupBy(forumPosts.topicId)
      : [],
    // Last post of each topic: only the start of its text leaves the
    // database, a listing never carries whole posts
    hasTopics
      ? db
          .selectDistinctOn([forumPosts.topicId], {
            topicId: forumPosts.topicId,
            id: forumPosts.id,
            authorId: forumPosts.authorId,
            createdAt: forumPosts.createdAt,
            // A constant of ours, inlined so the planner sees an integer
            start: sql<string>`left(${forumPosts.content}, ${sql.raw(String(EXCERPT_SOURCE_LENGTH))})`,
          })
          .from(forumPosts)
          .where(inArray(forumPosts.topicId, topicIds))
          .orderBy(forumPosts.topicId, desc(forumPosts.createdAt), desc(forumPosts.id))
      : [],
  ]);

  const countMap = new Map(postCounts.map((p) => [p.topicId, p.count]));
  const lastMap = new Map(lastPosts.map((p) => [p.topicId, p]));

  return {
    ...category,
    topics: topics.map((topic) => {
      const last = lastMap.get(topic.id);
      return {
        ...topic,
        replyCount: Math.max(0, (countMap.get(topic.id) || 0) - 1),
        lastPost: last
          ? {
              id: last.id,
              authorId: last.authorId,
              createdAt: last.createdAt,
              excerpt: postExcerpt(last.start),
            }
          : null,
      };
    }),
    pagination: paginationOf(page, limit, total?.value ?? 0),
  };
});
