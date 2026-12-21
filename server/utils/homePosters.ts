import { and, desc, eq, isNotNull, or, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { getStatsMany } from '../redis/cache';
import { homeSections, type HomeSettings } from '../../shared/utils/appearance';
import { searchIllustrated, selectFeatures } from './homeSelection';

// Resolve the visible sections once per dashboard. One ranking serves both
// charts and a single poster list feeds every collection. The studio can
// still query each resource independently while editing a draft.
export async function homePosters(home: HomeSettings) {
  const visible = new Set(homeSections(home).filter(row => row.visible).map(row => row.id));
  const shelf = visible.has('mosaic') || visible.has('discovery') || visible.has('uhd') || visible.has('shelf');
  const latestLoad = shelf ? latestPosters(home.source === 'manual' ? home.bannerHash : undefined) : undefined;
  // The default hero and shelf use the same ordering and visibility rules.
  // Manual picks and filtered/ranked features must use their own selection.
  const reuseLatest = home.source === 'auto' && !home.rule?.category && !home.rule?.bannerOnly
    && (home.rule?.sort ?? 'latest') === 'latest';
  const [featured, latest, rankings] = await Promise.all([
    visible.has('hero') ? featuredPosters(home, reuseLatest ? latestLoad : undefined) : undefined,
    latestLoad,
    visible.has('downloads') || visible.has('comments') ? posterRankings() : undefined,
  ]);
  return { featured, latest, rankings };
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
const rankingQuery = db.select({
  infoHash: torrents.infoHash, name: torrents.name, size: torrents.size,
  poster: torrents.poster, banner: torrents.banner, category: categories.name,
  comments: sql<number>`(select count(*)::int from ${torrentComments} where ${torrentComments.torrentId} = ${torrents.id})`,
}).from(torrents)
  .leftJoin(categories, eq(categories.id, torrents.categoryId))
  .where(and(eq(torrents.isApproved, true), eq(torrents.isActive, true),
    or(isNotNull(torrents.poster), isNotNull(torrents.banner))))
  .orderBy(desc(torrents.createdAt), torrents.infoHash)
  .limit(100).prepare('home_rankings');

// Bound the Redis pipeline even on large trackers. Use the same completed
// counter as the detail page, never the number of .torrent file requests.
export async function posterRankings() {
  const rows = await rankingQuery.execute();
  const stats = await getStatsMany(rows.map(row => row.infoHash)).catch(() => undefined);
  const scored = rows.map(row => ({ ...row, downloads: stats?.get(row.infoHash)?.completed ?? 0 }));
  return {
    downloads: scored.filter(row => row.downloads > 0).sort((a, b) => b.downloads - a.downloads).slice(0, 6),
    comments: scored.filter(row => row.comments > 0).sort((a, b) => b.comments - a.comments).slice(0, 3),
  };
}
