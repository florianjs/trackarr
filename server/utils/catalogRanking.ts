import { counters } from '../../shared/utils/catalogFilters';
import type { torrentQuerySchema } from './schemas';

type Query = ReturnType<typeof torrentQuerySchema.parse>;
type Stats = Record<(typeof counters)[number], number>;

export function usesLiveStats(q: Query) {
  return counters.some(key => key === q.sortBy) ||
    [q.minSeeders, q.maxSeeders, q.minLeechers, q.maxLeechers, q.minCompleted, q.maxCompleted]
      .some(value => value != null);
}

// Input is already in deterministic SQL order. Keep that order for equal counters.
export async function rankCatalog(
  candidates: { infoHash: string }[], q: Query,
  load: (hashes: string[]) => Promise<Map<string, Stats>>,
) {
  const key = counters.find(k => k === q.sortBy);
  const matches: { hash: string; stats: Stats }[] = [];
  for (let i = 0; i < candidates.length; i += 512) {
    const hashes = candidates.slice(i, i + 512).map(row => row.infoHash);
    const batch = await load(hashes);
    for (const hash of hashes) {
      const stats = batch.get(hash)!;
      if (stats.seeders < (q.minSeeders ?? 0) || stats.seeders > (q.maxSeeders ?? Infinity) ||
          stats.leechers < (q.minLeechers ?? 0) || stats.leechers > (q.maxLeechers ?? Infinity) ||
          stats.completed < (q.minCompleted ?? 0) || stats.completed > (q.maxCompleted ?? Infinity)) continue;
      matches.push({ hash, stats });
    }
  }
  const direction = q.order === 'asc' ? 1 : -1;
  if (key) matches.sort((a, b) => direction * (a.stats[key] - b.stats[key]));
  const offset = (q.page - 1) * q.limit;
  const page = matches.slice(offset, offset + q.limit);
  return { total: matches.length, stats: new Map(page.map(row => [row.hash, row.stats])) };
}
