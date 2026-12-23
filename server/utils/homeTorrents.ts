import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { homeSections, type HomeSettings } from '../../shared/utils/appearance';
import { blockOptions } from '../../shared/utils/homeOptions';
import { db, schema } from '../db';
import { getStatsMany } from '../redis/cache';
import { categoryBranches } from './categoryBranch';

/** Latest torrents the "most seeded" and "to reseed" blocks choose from */
export const SWARM_POOL = 40;

const visible = and(eq(schema.torrents.isActive, true), eq(schema.torrents.isApproved, true));
const shape = {
  columns: { infoHash: true, name: true, size: true, createdAt: true },
  with: { category: { columns: { name: true } } },
  orderBy: desc(schema.torrents.createdAt),
} as const;
const latestQuery = db.query.torrents.findMany({ ...shape, where: visible, limit: sql.placeholder('limit') }).prepare('dashboard_latest');

async function counted(rows: Awaited<ReturnType<typeof latestQuery.execute>>) {
  // Without Redis the page still renders, with empty swarm counts
  const stats = await getStatsMany(rows.map((row) => row.infoHash)).catch(() => undefined);
  return rows.map((row) => ({
    ...row,
    category: row.category?.name ?? null,
    seeders: stats?.get(row.infoHash)?.seeders ?? 0,
    leechers: stats?.get(row.infoHash)?.leechers ?? 0,
  }));
}

export const latestTorrents = async (limit: number) => counted(await latestQuery.execute({ limit }));

export async function latestIn(categories: string[]) {
  const ids = await categoryBranches(categories);
  return counted(await db.query.torrents.findMany({ ...shape, where: and(visible, inArray(schema.torrents.categoryId, ids)), limit: SWARM_POOL }));
}

/** Lists of the visible blocks limited to some categories, by block id */
export async function filteredTorrents(home: HomeSettings) {
  const rows = homeSections(home).filter((row) => row.visible);
  const lists = await Promise.all((['latest', 'popular', 'rescue'] as const).map(async (id) => {
    const row = rows.find((item) => item.id === id);
    const { categories } = blockOptions(id, row?.options);
    return row && categories.length ? [[id, await latestIn(categories)] as const] : [];
  }));
  return Object.fromEntries(lists.flat());
}
