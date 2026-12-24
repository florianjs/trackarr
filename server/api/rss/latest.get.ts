import { db, schema } from '../../db';
import { getStatsMany } from '../../redis/cache';
import { and, desc, eq } from 'drizzle-orm';
import { requireFeedAccess } from '../../utils/feedAuth';
import { buildItemDescription, buildRSSFeed } from '../../utils/rssFeed';
import { z } from 'zod';

const querySchema = z.object({
  limit: z.coerce.number().min(1).max(100).default(50),
});

/**
 * GET /api/rss/latest
 * RSS feed for latest torrents
 */
export default defineEventHandler(async (event) => {
  await requireFeedAccess(event);
  const query = querySchema.parse(getQuery(event));

  const torrents = await db.query.torrents.findMany({
    where: and(
      eq(schema.torrents.isActive, true),
      eq(schema.torrents.isApproved, true)
    ),
    columns: { torrentData: false },
    with: {
      category: true,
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
    title: 'Trackarr - Latest Torrents',
    link: baseUrl,
    description: 'Latest torrent uploads on Trackarr',
    feedUrl: `${baseUrl}/api/rss/latest`,
    items: enriched.map((t) => ({
      title: t.name,
      link: `${baseUrl}/torrents/${t.infoHash}`,
      description: buildItemDescription(t),
      category: t.category?.name,
      pubDate: new Date(t.createdAt).toUTCString(),
      guid: t.infoHash,
    })),
  });

  setHeader(event, 'Content-Type', 'application/rss+xml; charset=utf-8');
  return rss;
});
