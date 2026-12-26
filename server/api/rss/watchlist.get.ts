import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../../db';
import { getStatsMany } from '../../redis/cache';
import { requireFeedAccess } from '../../utils/feedAuth';
import { buildItemDescription, buildRSSFeed } from '../../utils/rssFeed';
import { requireWatchlistEnabled, followedReleases } from '../../utils/watchlist';

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/**
 * GET /api/rss/watchlist
 * Private feed: approved uploads of the uploaders this member follows
 */
export default defineEventHandler(async (event) => {
  const userId = await requireFeedAccess(event);
  await requireWatchlistEnabled();
  const { limit } = querySchema.parse(getQuery(event));
  const ids = (await followedReleases(userId, limit)).map((row) => row.id);
  const torrents = ids.length ? await db.query.torrents.findMany({
    where: inArray(schema.torrents.id, ids),
    columns: { torrentData: false },
    with: { category: true, uploader: { columns: { username: true } } },
  }) : [];
  const order = new Map(ids.map((id, i) => [id, i]));
  torrents.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  const stats = await getStatsMany(torrents.map((row) => row.infoHash));

  const baseUrl = getRequestURL(event).origin;
  setHeader(event, 'Content-Type', 'application/rss+xml; charset=utf-8');
  setHeader(event, 'Cache-Control', 'private, no-store');
  return buildRSSFeed({
    title: 'Trackarr - Watchlist',
    link: baseUrl,
    // Never the passkey of the request
    feedUrl: `${baseUrl}/api/rss/watchlist`,
    description: 'New uploads from the uploaders you follow',
    items: torrents.map((row) => ({
      title: row.name,
      link: `${baseUrl}/torrents/${row.infoHash}`,
      description: buildItemDescription({ ...row, stats: stats.get(row.infoHash)! }),
      category: row.category?.name,
      pubDate: (row.approvedAt ?? row.createdAt).toUTCString(),
      guid: row.infoHash,
    })),
  });
});
