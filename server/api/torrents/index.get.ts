import { db, schema } from '../../db';
import { getStatsMany } from '../../redis/cache';
import { asc, desc, eq, ilike, sql, and, or, type SQL } from 'drizzle-orm';
import { validateQuery, torrentQuerySchema } from '../../utils/schemas';
import { escapeLike } from '../../utils/validation';
import { listCountKey, listCounts } from '../../utils/torrentListCount';

export default defineEventHandler(async (event) => {
  // Require authentication
  const { user } = await requireAuthSession(event);

  // Validate query parameters with Zod
  const query = validateQuery(event, torrentQuerySchema);

  const offset = (query.page - 1) * query.limit;

  // Check if user can see unapproved torrents
  const canSeeUnapproved = user.isAdmin || user.isModerator;

  // What the member asked for (search, category, approval queue). Kept apart
  // from who may see what: the total of the list is cached per filter
  const conditions: (SQL | undefined)[] = [];
  const countTerms: string[] = [];
  const countCategories: string[] = [];
  const pendingOnly = Boolean(query.pending && canSeeUnapproved);

  if (pendingOnly) {
    conditions.push(eq(schema.torrents.isApproved, false));
  }

  if (query.search) {
    // Intelligent search: if it looks like an infoHash, search by it too
    const isHash = /^[0-9a-fA-F]{40}$/.test(query.search);
    if (isHash) {
      conditions.push(eq(schema.torrents.infoHash, query.search.toLowerCase()));
      countTerms.push(query.search);
    } else {
      // Split search into terms for more flexible matching
      const terms = query.search.split(/\s+/).filter((t) => t.length > 0);
      countTerms.push(...terms);
      if (terms.length > 0) {
        conditions.push(
          and(...terms.map((term) => ilike(schema.torrents.name, `%${escapeLike(term)}%`)))
        );
      }
    }
  }
  if (query.categoryId) {
    // add category and subcategories filter
    const subcategories = await db.query.categories.findMany({
      where: eq(schema.categories.parentId, query.categoryId),
      columns: { id: true },
    });
    countCategories.push(query.categoryId, ...subcategories.map((subcat) => subcat.id));
    conditions.push(
      or(
          eq(schema.torrents.categoryId, query.categoryId),
          ...subcategories.map((subcat) => eq(schema.torrents.categoryId, subcat.id))
      )
    );
  }

  // Regular members see approved torrents, plus their own pending ones
  const approved = eq(schema.torrents.isApproved, true);
  const ownPending = and(
    eq(schema.torrents.uploaderId, user.id),
    eq(schema.torrents.isApproved, false)
  );
  const visible = canSeeUnapproved ? undefined : or(approved, ownPending);
  const whereClause = and(...conditions, visible);

  // Seeders/leechers live in Redis and cannot be sorted in SQL
  const sortColumn =
    query.sortBy === 'name'
      ? schema.torrents.name
      : query.sortBy === 'size'
        ? schema.torrents.size
        : schema.torrents.createdAt;
  const orderBy = query.order === 'asc' ? asc(sortColumn) : desc(sortColumn);

  // Get torrents with optional search
  const torrents = await db.query.torrents.findMany({
    where: whereClause,
    // Raw .torrent blob embeds the uploader's announce URL (passkey). The
    // description is only shown on the torrent page: not sent 25 times here
    columns: { torrentData: false, description: false },
    with: {
      category: true,
      torrentTags: { with: { tag: { columns: { id: true, name: true } } } },
    },
    // id breaks ties so offset pagination never repeats or skips a row
    orderBy: [orderBy, asc(schema.torrents.id)],
    limit: query.limit,
    offset,
  });

  // Total for the pagination: the part shared by every member comes from a
  // short cache (server/utils/torrentListCount.ts), the viewer's own pending
  // torrents are counted apart, on the uploader index
  const count = async (where: SQL | undefined) => {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.torrents)
      .where(where);
    return row?.count ?? 0;
  };
  const [shared, own] = await Promise.all([
    listCounts.getOrLoad(
      listCountKey({
        terms: countTerms,
        categoryIds: countCategories,
        pendingOnly,
        staff: canSeeUnapproved,
      }),
      () => count(and(...conditions, canSeeUnapproved ? undefined : approved))
    ),
    canSeeUnapproved ? 0 : count(and(...conditions, ownPending)),
  ]);
  const total = shared + own;

  // Enrich with live stats from Redis
  // One Redis round trip for every torrent of the page
  const statsByHash = await getStatsMany(torrents.map((torrent) => torrent.infoHash));

  const enriched = await Promise.all(
    torrents.map(async (torrent) => {
      const stats = statsByHash.get(torrent.infoHash)!;
      const { torrentTags, ...rest } = torrent;
      return {
        ...rest,
        tags: torrentTags.map((tt) => tt.tag),
        stats: {
          seeders: stats.seeders,
          leechers: stats.leechers,
          completed: stats.completed,
        },
      };
    })
  );

  return {
    data: enriched,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(total / query.limit),
    },
  };
});
