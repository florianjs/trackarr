import { and, eq, isNotNull, or } from 'drizzle-orm';
import { db, schema } from '../../db';
import { requireWatchlistEnabled, visibleTo } from '../../utils/watchlist';
import type { WatchedIds } from '../../../shared/utils/watchlist';

/** GET /api/watchlist/ids: what the bookmark buttons need to show their state */
export default defineEventHandler(async (event): Promise<WatchedIds> => {
  const { user } = await requireAuthSession(event);
  await requireWatchlistEnabled();
  const { watchlist: w, torrents: t } = schema;
  setHeader(event, 'Cache-Control', 'private, no-store');
  const rows = await db.select({ id: w.id, infoHash: t.infoHash, uploaderId: w.uploaderId })
    .from(w).leftJoin(t, eq(t.id, w.torrentId)).where(and(
      eq(w.userId, user.id), or(isNotNull(w.uploaderId), visibleTo(user)),
    ));
  const ids: WatchedIds = { torrent: {}, uploader: {} };
  for (const row of rows) {
    if (row.infoHash) ids.torrent[row.infoHash] = row.id;
    else if (row.uploaderId) ids.uploader[row.uploaderId] = row.id;
  }
  return ids;
});
