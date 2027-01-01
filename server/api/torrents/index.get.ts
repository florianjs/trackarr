import type { H3Event } from 'h3';
import type { z } from 'zod';
import { catalogCounts, catalogPage, mergedOnce, newestForMember } from '../../utils/catalogPage';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { canMergeTorrents } from '../../utils/mergeTorrents';
import { versionCounts } from '../../utils/releaseVersions';
import { categoryBranch } from '../../utils/categoryBranch';
import { usesLiveStats, rankCatalog, sharedRanking } from '../../utils/catalogRanking';
import { db, schema } from '../../db';
import { getCompletedMany, getStatsMany, getSwarmCountsMany } from '../../redis/cache';
import { asc, desc, eq, ilike, gte, lte, inArray, sql, and, or, type SQL } from 'drizzle-orm';
import { validateQuery, torrentQuerySchema } from '../../utils/schemas';
import { escapeLike } from '../../utils/validation';
import { listCountKey, listCounts } from '../../utils/torrentListCount';
import { contentActor } from '../../utils/contentActor';
import { canDownloadTorrent } from '../../../shared/utils/contentRights';

export default defineEventHandler((event) => listTorrents(event, () => validateQuery(event, torrentQuerySchema)));

/** The list for the member of this request, from its route or while the page renders */
export async function listTorrents(event: H3Event, readQuery: () => z.output<typeof torrentQuerySchema>) {
  // Require authentication
  const { user } = await requireAuthSession(event);
  const actor = contentActor(event, user);

  // Validate query parameters with Zod
  const query = readQuery();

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
    conditions.push(eq(schema.torrents.isApproved, false), eq(schema.torrents.isActive, true));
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
  const approved = and(eq(t.isActive, true), eq(t.isApproved, true));
  const ownPending = and(
    eq(t.isActive, true),
    eq(schema.torrents.uploaderId, user.id),
    eq(schema.torrents.isApproved, false)
  );
  const visible = canSeeUnapproved ? undefined : or(approved, ownPending);
  const matching = and(...conditions, visible);
  const whereClause = and(matching, mergedOnce(matching));

  const direction = query.order === 'asc' ? asc : desc;
  const orderBy = query.sortBy === 'name' ? direction(t.name)
    : query.sortBy === 'size' ? direction(t.size)
    : query.sortBy === 'uploaded' ? direction(t.createdAt) : desc(t.createdAt);
  const live = usesLiveStats(query);
  let ranked: Awaited<ReturnType<typeof rankCatalog>> | undefined;
  let hashes: string[] | undefined;
  // The uploader join is only needed to order by username.
  const candidates = (where: SQL | undefined) => {
    const rows = db.select({
      infoHash: t.infoHash, id: t.id, createdAt: t.createdAt, group: sql<string | null>`case when ${t.isApproved} then ${t.mergeGroup} end`,
    }).from(t);
    return query.sortBy === 'uploader'
      ? rows.leftJoin(users, eq(t.uploaderId, users.id)).where(where).orderBy(direction(users.username), asc(t.id))
      : rows.where(where).orderBy(orderBy, asc(t.id));
  };
  if (live) {
    await rateLimit(event, RATE_LIMITS.search);
    const rank = async (where: SQL | undefined) =>
      rankCatalog(await candidates(where), query, getStatsMany, getSwarmCountsMany, getCompletedMany);
    // Check the uploader index first. Never capture the first viewer's id
    // in the shared SQL. The final page below always rechecks visibility.
    const personal = !canSeeUnapproved &&
      (await db.select({ id: t.id }).from(t).where(ownPending).limit(1)).length > 0;
    ranked = personal
      ? await rank(matching)
      : await sharedRanking(query, countCategories, canSeeUnapproved,
          () => rank(and(...conditions, canSeeUnapproved ? undefined : approved)));
    hashes = [...ranked.stats.keys()];
  } else if (query.sortBy === 'uploader') {
    hashes = (await candidates(whereClause).limit(query.limit).offset(offset)).map(row => row.infoHash);
  }

  const plainListing = !canSeeUnapproved && !hashes && conditions.length === 0
    && query.sortBy === 'uploaded' && query.order === 'desc';
  const torrents = plainListing
    ? await newestForMember(user.id, query.limit, offset)
    : await catalogPage(ranked ? matching : whereClause, orderBy, query.limit, offset, hashes);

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
    if (ranked) return ranked;
    if (query.uploader || [query.minAge, query.maxAge, query.minSize, query.maxSize].some(n => n != null)) {
      return catalogCounts(matching);
    }
    const shared = and(...conditions, canSeeUnapproved ? undefined : approved);
    const [everyone, own] = await Promise.all([
      listCounts.getOrLoad(
        listCountKey({ terms: countTerms, categoryIds: countCategories, pendingOnly, staff: canSeeUnapproved }),
        () => catalogCounts(shared)
      ),
      canSeeUnapproved ? 0 : count(and(...conditions, ownPending)),
    ]);
    // Unapproved torrents always have their own row.
    return { total: everyone.total + own, rows: everyone.rows + own };
  }
  if (hashes) {
    const positions = new Map(hashes.map((hash, i) => [hash, i]));
    torrents.sort((a, b) => positions.get(a.infoHash)! - positions.get(b.infoHash)!);
  }
  const [counts, { total, rows }, statsByHash, canMerge] = await Promise.all([
    versionCounts(torrents.filter(row => row.isActive && row.isApproved)),
    totalCount(), ranked?.stats ?? getStatsMany(torrents.map(torrent => torrent.infoHash)),
    canMergeTorrents(actor),
  ]);

  const enriched = torrents.map((torrent) => {
    const stats = statsByHash.get(torrent.infoHash)!;
    const { torrentTags, ...rest } = torrent;
    return {
      ...rest,
      canDownload: canDownloadTorrent(actor, torrent),
      versionCount: counts.get(torrent.infoHash),
      tags: torrentTags.map((tt) => tt.tag),
      stats: {
        seeders: stats.seeders,
        leechers: stats.leechers,
        completed: stats.completed,
      },
    };
  });

  return {
    data: enriched,
    canMerge,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(rows / query.limit),
    },
  };
}
