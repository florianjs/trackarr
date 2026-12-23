import { categoryBranch, categoryBranches } from './categoryBranch';
import { and, desc, eq, ilike, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { HomeSelection } from '../../shared/utils/appearance';
import { releaseExcerpt } from '../../shared/utils/homeExcerpt';
import { db, schema } from '../db';
import { getStatsMany } from '../redis/cache';
import { escapeLike } from './validation';

const { torrents, categories, torrentComments } = schema;
const visible = and(eq(torrents.isApproved, true), eq(torrents.isActive, true),
  or(isNotNull(torrents.poster), isNotNull(torrents.banner)));

function illustrated() {
  return db.select({
    infoHash: torrents.infoHash, name: torrents.name, size: torrents.size,
    poster: torrents.poster, banner: torrents.banner, category: categories.name, createdAt: torrents.createdAt,
    description: sql<string | null>`left(${torrents.description}, 1200)`,
  }).from(torrents).leftJoin(categories, eq(categories.id, torrents.categoryId));
}

function excerpt<T extends { description: string | null }>(row: T) {
  return { ...row, description: releaseExcerpt(row.description) };
}

const recent = illustrated().where(visible)
  .orderBy(desc(torrents.createdAt), torrents.infoHash).limit(24).prepare('home_recent');

export async function searchIllustrated(search: string) {
  if (!search) return (await recent.execute()).map(excerpt);
  const match = ilike(torrents.name, '%' + escapeLike(search) + '%');
  const rows = await illustrated().where(and(visible, match)).orderBy(desc(torrents.createdAt), torrents.infoHash).limit(24);
  return rows.map(excerpt);
}

/** Latest illustrated torrents of some categories */
export async function illustratedIn(ids: string[]) {
  const rows = await illustrated().where(and(visible, inArray(torrents.categoryId, await categoryBranches(ids))))
    .orderBy(desc(torrents.createdAt), torrents.infoHash).limit(24);
  return rows.map(excerpt);
}

export async function selectFeatures({ source, rule, picks, bannerHash }: HomeSelection) {
  if (source === 'manual') {
    const hashes = picks?.length ? picks : bannerHash ? [bannerHash] : [];
    if (!hashes.length) return [];
    const rows = await illustrated().where(and(visible, inArray(torrents.infoHash, hashes)));
    return hashes.flatMap(hash => rows.filter(row => row.infoHash === hash).map(excerpt));
  }
  const limit = rule?.limit ?? 5;
  const sort = rule?.sort ?? 'latest';
  const rows = await illustrated().where(and(visible,
    rule?.bannerOnly ? isNotNull(torrents.banner) : undefined,
    rule?.category ? inArray(categories.id, await categoryBranch(rule.category)) : undefined,
  )).orderBy(desc(torrents.createdAt), torrents.infoHash).limit(sort === 'latest' ? limit : 100);

  if (rows.length && sort === 'downloads') {
    const stats = await getStatsMany(rows.map(row => row.infoHash)).catch(() => undefined);
    rows.sort((a, b) => (stats?.get(b.infoHash)?.completed ?? 0) - (stats?.get(a.infoHash)?.completed ?? 0));
  } else if (rows.length && sort === 'discussed') {
    const comments = await db.select({ hash: torrents.infoHash, n: sql<number>`count(*)::int` })
      .from(torrentComments).innerJoin(torrents, eq(torrentComments.torrentId, torrents.id))
      .where(inArray(torrents.infoHash, rows.map(row => row.infoHash))).groupBy(torrents.infoHash);
    const scores = new Map(comments.map(row => [row.hash, row.n]));
    rows.sort((a, b) => (scores.get(b.infoHash) ?? 0) - (scores.get(a.infoHash) ?? 0));
  }
  return rows.slice(0, limit).map(excerpt);
}
