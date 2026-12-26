import { equippedStyles } from '../../../utils/cosmetics';
import { memberStyles } from '../../../utils/trophies';
import { postQuotes } from '../../../utils/replies';
import { sharingRatio } from '../../../../shared/utils/trophies';
import { db } from '~~/server/db';
import { forumTopics, forumPosts } from '~~/server/db/schema';
import { eq, asc, count, inArray, sql } from 'drizzle-orm';
import { validateQuery } from '~~/server/utils/schemas';
import { forumPageSchema, paginationOf } from '~~/shared/utils/forum';
import { canViewProfileSection } from '~~/server/utils/profilePrivacy';

// Compiled once, never their rows
const topicQuery = db.query.forumTopics.findFirst({
  where: eq(forumTopics.id, sql.placeholder('id')),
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
}).prepare('forum_topic');
const postsQuery = db.query.forumPosts.findMany({
  where: eq(forumPosts.topicId, sql.placeholder('id')),
  // Same order as "first post of the topic" in the delete handler; the id
  // keeps pages stable when two posts share a timestamp
  orderBy: [asc(forumPosts.createdAt), asc(forumPosts.id)],
  limit: sql.placeholder('limit'),
  offset: sql.placeholder('offset'),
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
}).prepare('forum_posts');

/**
 * GET /api/forum/topics/:id?page=&limit=
 * A topic and one page of its posts, oldest first (50 by default, 100 at most)
 */
export default defineEventHandler(async (event) => {
  const { user: viewer } = await requireAuthSession(event);

  const id = getRouterParam(event, 'id');
  const { page, limit } = validateQuery(event, forumPageSchema);

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Topic ID is required',
    });
  }

  const topic = await topicQuery.execute({ id });

  if (!topic) {
    throw createError({
      statusCode: 404,
      message: 'Topic not found',
    });
  }

  // A post holds up to 50,000 characters: never the whole topic in one answer
  const [posts, [total]] = await Promise.all([
    postsQuery.execute({ id, limit, offset: (page - 1) * limit }),
    db.select({ value: count() }).from(forumPosts).where(eq(forumPosts.topicId, id)),
  ]);

  // Only aggregate activity for authors on this page.
  const authors = [...new Set(posts.map(post => post.authorId))];
  const [postActivity, topicActivity, styles, outfits, quotes] = await Promise.all([
    authors.length
      ? db.select({ author: forumPosts.authorId, total: count() })
          .from(forumPosts).where(inArray(forumPosts.authorId, authors)).groupBy(forumPosts.authorId)
      : [],
    authors.length
      ? db.select({ author: forumTopics.authorId, total: count() })
          .from(forumTopics).where(inArray(forumTopics.authorId, authors)).groupBy(forumTopics.authorId)
      : [],
    memberStyles(authors),
    equippedStyles(authors),
    postQuotes(posts, limit),
  ]);
  const postCounts = new Map(postActivity.map(row => [row.author, row.total]));
  const topicCounts = new Map(topicActivity.map(row => [row.author, row.total]));
  const isStaff = viewer.isAdmin || viewer.isModerator;

  return {
    ...topic,
    posts: posts.map(post => {
      const { uploaded, downloaded, createdAt, ...author } = post.author;
      const style = styles.get(post.authorId);
      const owner = viewer.id === post.authorId;
      const privacySettings = { privateProfile: style?.privateProfile, profilePrivacy: style?.profilePrivacy };
      const canSeeStats = canViewProfileSection(privacySettings, 'stats', owner, isStaff);
      const canSeeForumStats = canViewProfileSection(privacySettings, 'forumStats', owner, isStaff);
      const canSeeShowcase = canViewProfileSection(privacySettings, 'trophiesShowcase', owner, isStaff);
      const stats = {
        ...(canSeeStats ? { uploaded, downloaded, createdAt, ratio: sharingRatio(uploaded, downloaded) } : {}),
        ...(canSeeForumStats ? {
          topicCount: topicCounts.get(post.authorId) ?? 0,
          postCount: postCounts.get(post.authorId) ?? 0,
        } : {}),
      };
      return {
        ...post,
        quote: post.replyTo ? quotes.get(post.replyTo) : undefined,
        author: {
          ...author,
          ...(canSeeShowcase ? { outfit: outfits.get(post.authorId) } : {}),
          stats: Object.keys(stats).length ? stats : undefined,
          ...(canSeeShowcase ? {
            title: style?.title ? { name: style.title.name, nameKey: style.title.nameKey } : undefined,
            icon: style?.icon,
            image: style?.image,
          } : {}),
        },
      };
    }),
    pagination: paginationOf(page, limit, total?.value ?? 0),
  };
});
