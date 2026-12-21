import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '../db';

const { torrents: t } = schema;
// The raw .torrent may contain a private passkey. Descriptions belong on
// the detail page. Use the same projection regardless of pagination.
const fields = {
  columns: { torrentData: false, description: false },
  with: {
    category: true,
    uploader: { columns: { id: true, username: true } },
    torrentTags: { with: { tag: { columns: { id: true, name: true } } } },
  },
} as const;

// Reuse the query plan, never the member's rows.
const newest = db.query.torrents.findMany({
  ...fields,
  where: and(eq(t.isActive, true), or(eq(t.isApproved, true), eq(t.uploaderId, sql.placeholder('member')))),
  orderBy: [desc(t.createdAt), asc(t.id)],
  limit: sql.placeholder('size'),
}).prepare('catalog_newest');

export function newestForMember(member: string, size: number) {
  return newest.execute({ member, size });
}

export function catalogPage(
  where: SQL | undefined, order: SQL, limit: number, offset: number, hashes?: string[],
) {
  // Break ties the same way inside and outside the subquery. For deep
  // pages, pick IDs first so only the returned rows pay for the joins.
  const orderBy = [order, asc(t.id)];
  if (hashes) {
    where = and(where, inArray(t.infoHash, hashes));
    offset = 0;
  } else if (offset >= 100) {
    const ids = db.select({ id: t.id }).from(t).where(where)
      .orderBy(...orderBy).limit(limit).offset(offset);
    where = inArray(t.id, ids);
    offset = 0;
  }
  return db.query.torrents.findMany({ ...fields, where, orderBy, limit, offset });
}
