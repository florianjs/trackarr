import { and, desc, eq, isNotNull, or, sql } from 'drizzle-orm';
import { db, schema } from '../../db';
import { getStatsMany } from '../../redis/cache';
import { requireAuthSession } from '../../utils/adminAuth';

// Bound the Redis pipeline even on large trackers. Use the same completed
// counter as the detail page, never the number of .torrent file requests.
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);
  const { torrents, categories, torrentComments } = schema;
  const rows = await db.select({
    infoHash: torrents.infoHash, name: torrents.name, size: torrents.size,
    poster: torrents.poster, banner: torrents.banner, category: categories.name,
    comments: sql<number>`(select count(*)::int from ${torrentComments} where ${torrentComments.torrentId} = ${torrents.id})`,
  }).from(torrents)
    .leftJoin(categories, eq(categories.id, torrents.categoryId))
    .where(and(eq(torrents.isApproved, true), eq(torrents.isActive, true),
      or(isNotNull(torrents.poster), isNotNull(torrents.banner))))
    .orderBy(desc(torrents.createdAt), torrents.infoHash)
    .limit(100);
  const stats = await getStatsMany(rows.map(row => row.infoHash)).catch(() => undefined);
  const scored = rows.map(row => ({ ...row, downloads: stats?.get(row.infoHash)?.completed ?? 0 }));
  return {
    downloads: scored.filter(row => row.downloads > 0).sort((a, b) => b.downloads - a.downloads).slice(0, 6),
    comments: scored.filter(row => row.comments > 0).sort((a, b) => b.comments - a.comments).slice(0, 3),
  };
});
