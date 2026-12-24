import { equippedStyles } from '../../../utils/cosmetics';
import { memberStyles } from '../../../utils/trophies';
import { postQuotes } from '../../../utils/replies';
import { sharingRatio } from '../../../../shared/utils/trophies';
import { db } from '~~/server/db';
import { forumTopics, forumPosts } from '~~/server/db/schema';
import { eq, asc, count, inArray } from 'drizzle-orm';
import { validateQuery } from '~~/server/utils/schemas';
import { forumPageSchema, paginationOf } from '~~/shared/utils/forum';

/**
 * GET /api/forum/topics/:id?page=&limit=
 * A topic and one page of its posts, oldest first (50 by default, 100 at most)
 */
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);

  const id = getRouterParam(event, 'id');
  const { page, limit } = validateQuery(event, forumPageSchema);

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Topic ID is required',
    });
  }

  const topic = await db.query.forumTopics.findFirst({
    where: eq(forumTopics.id, id),
    with: {
      category: true,
      author: {
        columns: {
          id: true,
          username: true,
          avatarUrl: true,
          isAdmin: true,
          isModerator: true,
        },
      },
    },
  });

  if (!topic) {
    throw createError({
      statusCode: 404,
      message: 'Topic not found',
    });
  }

  // A post holds up to 50,000 characters: never the whole topic in one answer
  const [posts, [total]] = await Promise.all([
    db.query.forumPosts.findMany({
      where: eq(forumPosts.topicId, id),
      // Same order as "first post of the topic" in the delete handler; the id
      // keeps pages stable when two posts share a timestamp
      orderBy: [asc(forumPosts.createdAt), asc(forumPosts.id)],
      limit,
      offset: (page - 1) * limit,
      with: {
        author: {
          columns: {
            id: true,
            username: true,
            avatarUrl: true,
            createdAt: true,
            uploaded: true,
            downloaded: true,
            isAdmin: true,
            isModerator: true,
          },
        },
      },
    }),
    db.select({ value: count() }).from(forumPosts).where(eq(forumPosts.topicId, id)),
  ]);

  // Only aggregate activity for authors on this page.
  const authors = [...new Set(posts.map(post => post.authorId))];
  const activity = authors.length
    ? await db.select({ author: forumPosts.authorId, total: count() })
        .from(forumPosts).where(inArray(forumPosts.authorId, authors)).groupBy(forumPosts.authorId)
    : [];
  const [styles, outfits, quotes] = await Promise.all([memberStyles(authors), equippedStyles(authors), postQuotes(posts, limit)]);
  const counts = new Map(activity.map(row => [row.author, row.total]));

  return {
    ...topic,
    posts: posts.map(post => {
      const { uploaded, downloaded, createdAt, ...author } = post.author;
      const style = styles.get(post.authorId);
      const stats = style?.privateProfile ? null : {
        uploaded, downloaded, createdAt, ratio: sharingRatio(uploaded, downloaded),
        postCount: counts.get(post.authorId) ?? 0,
      };
      return { ...post, quote: post.replyTo ? quotes.get(post.replyTo) : undefined, author: { ...author, outfit: outfits.get(post.authorId), stats, title: style?.title ? { name: style.title.name, nameKey: style.title.nameKey } : undefined, icon: style?.icon, image: style?.image } };
    }),
    pagination: paginationOf(page, limit, total?.value ?? 0),
  };
});
