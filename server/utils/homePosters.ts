import { and, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { getStatsMany } from '../redis/cache';
import { homeSections, type HomeSettings } from '../../shared/utils/appearance';
import { blockOptions, isShelf } from '../../shared/utils/homeOptions';
import { categoryBranches } from './categoryBranch';
import { illustratedIn, searchIllustrated, selectFeatures } from './homeSelection';

// Resolve the visible sections once per dashboard. One ranking serves both
// charts and a single poster list feeds every collection. The studio can
// still query each resource independently while editing a draft.
export async function homePosters(home: HomeSettings) {
  const rows = homeSections(home).filter(row => row.visible);
  const visible = new Set(rows.map(row => row.id));
  // Collections read the shared list, unless limited to some categories
  const collections = rows.flatMap(({ id, options }) => id === 'mosaic' || id === 'discovery' || id === 'uhd' || isShelf(id)
    ? [{ id, facts: blockOptions(id, options).facts, categories: blockOptions(id, options).categories }] : []);
  const shelf = collections.some(row => !row.categories.length);
  const swarm = (list: typeof collections) => list.some(row => row.facts.includes('seeders') || row.facts.includes('leechers'));
  const latestLoad = shelf ? latestPosters(home.source === 'manual' ? home.bannerHash : undefined) : undefined;
  // The default hero and shelf use the same ordering and visibility rules.
  // Manual picks and filtered/ranked features must use their own selection.
  const reuseLatest = home.source === 'auto' && !home.rule?.category && !home.rule?.bannerOnly
    && (home.rule?.sort ?? 'latest') === 'latest';
  const [featured, latest, rankings, filtered] = await Promise.all([
    visible.has('hero') ? featuredPosters(home, reuseLatest ? latestLoad : undefined) : undefined,
    latestLoad && swarm(collections.filter(row => !row.categories.length)) ? latestLoad.then(withSwarm) : latestLoad,
    visible.has('downloads') || visible.has('comments') ? homeRankings(rows) : undefined,
    Promise.all(collections.filter(row => row.categories.length).map(async row => {
      const list = await illustratedIn(row.categories);
      return [row.id, swarm([row]) ? await withSwarm(list) : list] as const;
    })).then(lists => Object.fromEntries(lists)),
  ]);
  return { featured, latest, rankings, filtered };
}

/** Seeders and leechers, only asked for when a block shows them */
export async function withSwarm<T extends { infoHash: string }>(rows: T[]) {
  const stats = await getStatsMany(rows.map(row => row.infoHash)).catch(() => undefined);
  return rows.map(row => ({ ...row, seeders: stats?.get(row.infoHash)?.seeders ?? 0, leechers: stats?.get(row.infoHash)?.leechers ?? 0 }));
}

export async function featuredPosters(home: HomeSettings, latest?: ReturnType<typeof latestPosters>) {
  const rows = latest ? (await latest).slice(0, home.rule?.limit ?? 5) : await selectFeatures(home);
  const hashes = rows.map(row => row.infoHash);
  const standalone = home.source === 'manual' && !home.picks?.length;
  // Share only the copy for visible, approved releases. Never send the draft.
  return { rows, settings: {
    source: home.source, picks: standalone ? [] : hashes,
    title: standalone ? home.title : '', description: standalone ? home.description : '',
    bannerHash: standalone ? hashes[0] : undefined,
    captions: home.captions?.filter(c => standalone ? !c.hash : !!c.hash && hashes.includes(c.hash)),
    rule: home.rule ? { ...home.rule, category: '' } : undefined,
  } };
}

export async function latestPosters(selected?: string) {
  const rows = await searchIllustrated('');
  if (selected && !rows.some(row => row.infoHash === selected)) {
    rows.push(...await selectFeatures({ source: 'manual', bannerHash: selected }));
  }
  return rows.map(row => ({ ...row, pinned: row.infoHash === selected }));
}

const { torrents, categories, torrentComments } = schema;
const illustrated = and(eq(torrents.isApproved, true), eq(torrents.isActive, true),
  or(isNotNull(torrents.poster), isNotNull(torrents.banner)));
const ranked = () => db.select({
  infoHash: torrents.infoHash, name: torrents.name, size: torrents.size,
  poster: torrents.poster, banner: torrents.banner, category: categories.name,
  comments: sql<number>`(select count(*)::int from ${torrentComments} where ${torrentComments.torrentId} = ${torrents.id})`,
}).from(torrents)
  .leftJoin(categories, eq(categories.id, torrents.categoryId))
  .orderBy(desc(torrents.createdAt), torrents.infoHash)
  .limit(100);
const rankingQuery = ranked().where(illustrated).prepare('home_rankings');

/** One query for both charts, and another for a chart limited to some categories */
async function homeRankings(rows: ReturnType<typeof homeSections>) {
  const of = (id: 'downloads' | 'comments') => blockOptions(id, rows.find(row => row.id === id)?.options);
  const [downloads, comments] = [of('downloads'), of('comments')];
  const shared = downloads.categories.length && comments.categories.length ? undefined : posterRankings();
  const [first, second] = await Promise.all([downloads, comments].map(row => row.categories.length ? posterRankings(row.categories) : shared));
  return {
    downloads: first?.downloads.slice(0, downloads.count) ?? [],
    comments: second?.comments.slice(0, comments.count) ?? [],
  };
}

// Bound the Redis pipeline even on large trackers. Use the same completed
// counter as the detail page, never the number of .torrent file requests.
export async function posterRankings(categoryIds: string[] = []) {
  const rows = categoryIds.length
    ? await ranked().where(and(illustrated, inArray(torrents.categoryId, await categoryBranches(categoryIds))))
    : await rankingQuery.execute();
  const stats = await getStatsMany(rows.map(row => row.infoHash)).catch(() => undefined);
  const scored = rows.map(row => {
    const { completed = 0, seeders = 0, leechers = 0 } = stats?.get(row.infoHash) ?? {};
    return { ...row, downloads: completed, seeders, leechers };
  });
  return {
    downloads: scored.filter(row => row.downloads > 0).sort((a, b) => b.downloads - a.downloads).slice(0, 24),
    comments: scored.filter(row => row.comments > 0).sort((a, b) => b.comments - a.comments).slice(0, 24),
  };
}
