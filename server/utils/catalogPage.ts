import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '../db';

const { torrents: t } = schema;
const DEEP_OFFSET = 100;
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

/**
 * One row per merged group (#405) among the rows that match: the main release
 * when it matches, else the newest that does. A search for "2160p" must still
 * find a group whose main release is in 1080p. Combine it with the same filter.
 */
export function mergedOnce(where: SQL | undefined) {
  return or(isNull(t.mergeGroup), eq(t.isApproved, false), inArray(t.id,
    db.selectDistinctOn([t.mergeGroup], { id: t.id }).from(t)
      .where(and(where, eq(t.isApproved, true), isNotNull(t.mergeGroup)))
      .orderBy(t.mergeGroup, desc(sql`${t.id} = ${t.mergeGroup}`), desc(t.createdAt), asc(t.id))));
}

/** Count all matching torrents, but paginate only the rows shown after merging. */
export async function catalogCounts(where: SQL | undefined) {
  const [counts] = await db.select({
    total: sql<number>`count(*)::int`,
    rows: sql<number>`count(*) filter (where ${mergedOnce(where)})::int`,
  }).from(t).where(where);
  return counts!;
}

// Reuse the query plan, never the member's rows.
const visible = and(eq(t.isActive, true), or(eq(t.isApproved, true), eq(t.uploaderId, sql.placeholder('member'))));
const forMember = and(visible, mergedOnce(eq(t.isActive, true)));
const newestFirst = [desc(t.createdAt), asc(t.id)];
const newest = db.query.torrents.findMany({
  ...fields, where: forMember, orderBy: newestFirst,
  limit: sql.placeholder('size'), offset: sql.placeholder('offset'),
}).prepare('catalog_newest');
// Deep pages pick the ids first, like catalogPage below
const newestDeep = db.query.torrents.findMany({
  ...fields, orderBy: newestFirst, limit: sql.placeholder('size'),
  where: inArray(t.id, db.select({ id: t.id }).from(t).where(forMember).orderBy(...newestFirst)
    .limit(sql.placeholder('size')).offset(sql.placeholder('offset'))),
}).prepare('catalog_newest_deep');

export function newestForMember(member: string, size: number, offset = 0) {
  return (offset >= DEEP_OFFSET ? newestDeep : newest).execute({ member, size, offset });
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
  } else if (offset >= DEEP_OFFSET) {
    const ids = db.select({ id: t.id }).from(t).where(where)
      .orderBy(...orderBy).limit(limit).offset(offset);
    where = inArray(t.id, ids);
    offset = 0;
  }
  return db.query.torrents.findMany({ ...fields, where, orderBy, limit, offset });
}
