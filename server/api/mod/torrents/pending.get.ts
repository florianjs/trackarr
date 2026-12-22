import { listPage } from '~~/shared/utils/listPages';
import { db, schema } from '~~/server/db';
import { importedIds } from '../../../federation/catalog';
import { requireModeratorSession } from '~~/server/utils/adminAuth';
import { and, count, eq, desc } from 'drizzle-orm';

export default defineEventHandler(async (event) => {
  await requireModeratorSession(event);

  const value = getQuery(event).page;
  const slice = listPage(value, 12);
  const where = and(eq(schema.torrents.isApproved, false), eq(schema.torrents.isActive, true));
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

  const imported = await importedIds(db, pendingTorrents);
  const data = pendingTorrents.map(row => ({ ...row, federated: imported.has(row.id) }));
  if (value == null) return data;
  const [total] = await db.select({ n: count() }).from(schema.torrents).where(where);
  return { data, pagination: slice.pagination(total?.n ?? 0) };
});
