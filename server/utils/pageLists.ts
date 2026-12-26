import { blockOptions } from '../../shared/utils/homeOptions';
import type { PageBlock, PageRelease, PageView } from '../../shared/utils/sitePages';

export type ListFilter = { categories: string[]; week: boolean; uhd: boolean };
type Candidate = Omit<PageRelease, 'seeders' | 'leechers'>;
type Stats = Map<string, { seeders: number; leechers: number }>;

// Group only within one authorized request. Ordering and presentation don't
// affect the candidate pool. Never share results across viewers or drafts.
export async function pageLists(blocks: PageBlock[], load: (filter: ListFilter) => Promise<Candidate[]>,
  stats: (hashes: string[]) => Promise<Stats>) {
  const groups = new Map<string, { filter: ListFilter; rows: PageBlock[] }>();
  for (const row of blocks) {
    if (row.type !== 'releases') continue;
    const categories = [...blockOptions('latest', row.options).categories].sort();
    const filter = { categories, week: !!row.week, uhd: !!row.uhd };
    const key = JSON.stringify(filter);
    const group = groups.get(key) ?? { filter, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  const lists: PageView['lists'] = {};
  const failed: string[] = [];
  const pool = await Promise.all([...groups.values()].map(async ({ filter, rows }) => {
    try {
      return { rows, items: await load(filter) };
    } catch {
      failed.push(...rows.map(row => row.id));
      return { rows: [], items: [] };
    }
  }));
  const hashes = [...new Set(pool.flatMap(group => group.items.map(row => row.hash)))];
  const counts = hashes.length ? await stats(hashes).catch(() => null) : new Map<string, { seeders: number; leechers: number }>();
  for (const { rows, items } of pool) {
    for (const row of rows) {
      if (!counts) { failed.push(row.id); continue; }
      const result = items.map(item => {
        const swarm = counts.get(item.hash);
        return { ...item, seeders: swarm?.seeders ?? 0, leechers: swarm?.leechers ?? 0 };
      });
      if (row.order === 'popular') result.sort((a,b) => b.seeders - a.seeders);
      if (row.order === 'rare') result.sort((a,b) => a.seeders - b.seeders);
      lists[row.id] = result.slice(0, blockOptions('latest', row.options).count);
    }
  }
  return { lists, failed };
}
