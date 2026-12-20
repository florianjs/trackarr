import { listPage } from '~~/shared/utils/listPages';
import { db, schema } from '~~/server/db';
import { requireModeratorSession } from '~~/server/utils/adminAuth';
import { count, eq, desc } from 'drizzle-orm';

export default defineEventHandler(async (event) => {
  await requireModeratorSession(event);

  const value = getQuery(event).page;
  const slice = listPage(value, 12);
  const where = eq(schema.torrents.isApproved, false);
  const pendingTorrents = await db.query.torrents.findMany({
    where,
    ...(value != null && { limit: slice.limit, offset: slice.offset }),
    // Raw .torrent blob embeds the uploader's announce URL (passkey)
    columns: { torrentData: false },
    with: {
      uploader: {
        columns: {
          id: true,
          username: true,
        },
      },
      category: true,
    },
    orderBy: [desc(schema.torrents.createdAt), desc(schema.torrents.id)],
  });

  if (value == null) return pendingTorrents;
  const [total] = await db.select({ n: count() }).from(schema.torrents).where(where);
  return { data: pendingTorrents, pagination: slice.pagination(total?.n ?? 0) };
});
