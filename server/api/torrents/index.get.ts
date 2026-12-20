import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { versionCounts } from '../../utils/releaseVersions';
import { categoryBranch } from '../../utils/categoryBranch';
import { usesLiveStats, rankCatalog } from '../../utils/catalogRanking';
import { db, schema } from '../../db';
import { getStatsMany } from '../../redis/cache';
import { asc, desc, eq, ilike, gte, lte, inArray, sql, and, or, type SQL } from 'drizzle-orm';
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
    countCategories.push(...await categoryBranch(query.categoryId));
    conditions.push(inArray(schema.torrents.categoryId, countCategories));
  }

  const { torrents: t, users } = schema;
  const now = Date.now();
  const day = 86_400_000;
  if (query.minAge != null) conditions.push(lte(t.createdAt, new Date(now - query.minAge * day)));
  if (query.maxAge != null) conditions.push(gte(t.createdAt, new Date(now - query.maxAge * day)));
  if (query.minSize != null) conditions.push(gte(t.size, Math.ceil(query.minSize * 2 ** 20)));
  if (query.maxSize != null) conditions.push(lte(t.size, Math.floor(query.maxSize * 2 ** 20)));
  if (query.uploader) {
    conditions.push(inArray(t.uploaderId, db.select({ id: users.id }).from(users)
      .where(ilike(users.username, `%${escapeLike(query.uploader)}%`))));
  }

  // Regular members see approved torrents, plus their own pending ones
  const approved = eq(schema.torrents.isApproved, true);
  const ownPending = and(
    eq(schema.torrents.uploaderId, user.id),
    eq(schema.torrents.isApproved, false)
  );
  const visible = canSeeUnapproved ? undefined : or(approved, ownPending);
  const whereClause = and(...conditions, visible);

  const direction = query.order === 'asc' ? asc : desc;
  const orderBy = query.sortBy === 'name' ? direction(t.name)
    : query.sortBy === 'size' ? direction(t.size)
    : query.sortBy === 'uploaded' ? direction(t.createdAt) : desc(t.createdAt);
  const live = usesLiveStats(query);
  let ranked: Awaited<ReturnType<typeof rankCatalog>> | undefined;
  let hashes: string[] | undefined;
  // Only live counters require all matching hashes. All other sorts page in SQL.
  // Live sorting reads counters for every matching release, not just this page.
  if (live) await rateLimit(event, RATE_LIMITS.search);
  if (live || query.sortBy === 'uploader') {
    const candidates = db.select({ infoHash: t.infoHash }).from(t)
      .leftJoin(users, eq(t.uploaderId, users.id)).where(whereClause)
      .orderBy(query.sortBy === 'uploader' ? direction(users.username) : orderBy, asc(t.id));
    if (live) {
      ranked = await rankCatalog(await candidates, query, getStatsMany);
      hashes = [...ranked.stats.keys()];
    } else {
      hashes = (await candidates.limit(query.limit).offset(offset)).map(row => row.infoHash);
    }
  }

  const torrents = await db.query.torrents.findMany({
    where: hashes ? and(whereClause, inArray(t.infoHash, hashes)) : whereClause,
    // Raw .torrent blob embeds the uploader's announce URL (passkey). The
    // description is only shown on the torrent page: not sent 25 times here
    columns: { torrentData: false, description: false },
    with: {
      category: true,
      uploader: { columns: { id: true, username: true } },
      torrentTags: { with: { tag: { columns: { id: true, name: true } } } },
    },
    // id breaks ties so offset pagination never repeats or skips a row
    orderBy: [orderBy, asc(schema.torrents.id)],
    limit: query.limit,
    offset: hashes ? 0 : offset,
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
  async function totalCount() {
    if (ranked) return ranked.total;
    if (query.uploader || [query.minAge, query.maxAge, query.minSize, query.maxSize].some(n => n != null)) {
      return count(whereClause);
    }
    const [shared, own] = await Promise.all([
      listCounts.getOrLoad(
        listCountKey({ terms: countTerms, categoryIds: countCategories, pendingOnly, staff: canSeeUnapproved }),
        () => count(and(...conditions, canSeeUnapproved ? undefined : approved))
      ),
      canSeeUnapproved ? 0 : count(and(...conditions, ownPending)),
    ]);
    return shared + own;
  }
  if (hashes) {
    const positions = new Map(hashes.map((hash, i) => [hash, i]));
    torrents.sort((a, b) => positions.get(a.infoHash)! - positions.get(b.infoHash)!);
  }
  const [counts, total, statsByHash] = await Promise.all([
    versionCounts(torrents.filter(row => row.isActive && row.isApproved)),
    totalCount(), ranked?.stats ?? getStatsMany(torrents.map(torrent => torrent.infoHash)),
  ]);

  const enriched = await Promise.all(
    torrents.map(async (torrent) => {
      const stats = statsByHash.get(torrent.infoHash)!;
      const { torrentTags, ...rest } = torrent;
      return {
        ...rest,
        versionCount: counts.get(torrent.infoHash),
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
