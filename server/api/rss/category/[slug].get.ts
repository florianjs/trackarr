import { categoryBranch } from '../../../utils/categoryBranch';
import { db, schema } from '../../../db';
import { getStatsMany } from '../../../redis/cache';
import { desc, eq, and, inArray } from 'drizzle-orm';
import { requireFeedAccess } from '../../../utils/feedAuth';
import { buildItemDescription, buildRSSFeed } from '../../../utils/rssFeed';
import { z } from 'zod';

const paramsSchema = z.object({
  slug: z.string().min(1),
});

const querySchema = z.object({
  limit: z.coerce.number().min(1).max(100).default(50),
});

/**
 * GET /api/rss/category/[slug]
 * RSS feed for a specific category
 */
export default defineEventHandler(async (event) => {
  await requireFeedAccess(event);
  const params = paramsSchema.parse(getRouterParams(event));
  const query = querySchema.parse(getQuery(event));

  // Find category
  const category = await db.query.categories.findFirst({
    where: eq(schema.categories.slug, params.slug),
  });

  if (!category) {
    throw createError({
      statusCode: 404,
      message: 'Category not found',
    });
  }

  const torrents = await db.query.torrents.findMany({
    where: and(
      eq(schema.torrents.isActive, true),
      eq(schema.torrents.isApproved, true),
      inArray(schema.torrents.categoryId, await categoryBranch(category.id))
    ),
    columns: { torrentData: false },
    with: {
      uploader: {
        columns: { username: true },
      },
    },
    orderBy: [desc(schema.torrents.createdAt)],
    limit: query.limit,
  });

  // Get stats from Redis
  // One Redis round trip for every torrent of the page
  const statsByHash = await getStatsMany(torrents.map((t) => t.infoHash));

  const enriched = await Promise.all(
    torrents.map(async (t) => ({
      ...t,
      stats: statsByHash.get(t.infoHash)!,
    }))
  );

  // Build RSS XML
  const baseUrl = getRequestURL(event).origin;
  const rss = buildRSSFeed({
    title: `Trackarr - ${category.name}`,
    link: baseUrl,
    description: `Latest ${category.name} torrents on Trackarr`,
    feedUrl: `${baseUrl}/api/rss/category/${params.slug}`,
    items: enriched.map((t) => ({
      title: t.name,
      link: `${baseUrl}/torrents/${t.infoHash}`,
      description: buildItemDescription(t),
      category: category.name,
      pubDate: new Date(t.createdAt).toUTCString(),
      guid: t.infoHash,
    })),
  });

  setHeader(event, 'Content-Type', 'application/rss+xml; charset=utf-8');
  return rss;
});
