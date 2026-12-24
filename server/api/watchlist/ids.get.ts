import { eq } from 'drizzle-orm';
import { db, schema } from '../../db';
import type { WatchedIds } from '../../../shared/utils/watchlist';

/** GET /api/watchlist/ids: what the bookmark buttons need to show their state */
export default defineEventHandler(async (event): Promise<WatchedIds> => {
  const { user } = await requireAuthSession(event);
  const { watchlist: w, torrents: t } = schema;
  setHeader(event, 'Cache-Control', 'private, no-store');
  const rows = await db.select({ id: w.id, infoHash: t.infoHash, uploaderId: w.uploaderId })
    .from(w).leftJoin(t, eq(t.id, w.torrentId)).where(eq(w.userId, user.id));
  const ids: WatchedIds = { torrent: {}, uploader: {} };
  for (const row of rows) {
    if (row.infoHash) ids.torrent[row.infoHash] = row.id;
    else if (row.uploaderId) ids.uploader[row.uploaderId] = row.id;
  }
  return ids;
});
