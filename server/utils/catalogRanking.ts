import { counters } from '../../shared/utils/catalogFilters';
import type { torrentQuerySchema } from './schemas';

type Query = ReturnType<typeof torrentQuerySchema.parse>;
type Stats = Record<(typeof counters)[number], number>;
type Swarm = Pick<Stats, 'seeders' | 'leechers'> & { completed?: number };
type Ranking = { total: number; stats: Map<string, Stats> };

export function usesLiveStats(q: Query) {
  return counters.some(key => key === q.sortBy) ||
    [q.minSeeders, q.maxSeeders, q.minLeechers, q.maxLeechers, q.minCompleted, q.maxCompleted]
      .some(value => value != null);
}

// Only coalesce work in progress. A completed total could reveal a release
// hidden by moderation, even when the final page rechecks every row.
const pending = new Map<string, Promise<Ranking>>();

export function sharedRanking(
  query: Query, categories: string[], staff: boolean, load: () => Promise<Ranking>,
) {
  // Relative date bounds move with each request.
  if (query.minAge != null || query.maxAge != null) return load();
  const key = JSON.stringify([staff, categories, query]);
  const active = pending.get(key);
  if (active) return active;
  if (pending.size >= 256) return load();
  const ranking = load().finally(() => pending.delete(key));
  pending.set(key, ranking);
  return ranking;
}

// Input is already in deterministic SQL order. Keep that order for equal counters.
export async function rankCatalog(
  candidates: { infoHash: string }[], q: Query,
  load: (hashes: string[], options?: { scanSize: number }) => Promise<Map<string, Stats>>,
  loadSwarms?: (hashes: string[]) => Promise<Map<string, Swarm>>,
): Promise<Ranking> {
  const key = counters.find(k => k === q.sortBy);
  const needCompleted = !loadSwarms || key === 'completed' || q.minCompleted != null || q.maxCompleted != null;
  const offset = (q.page - 1) * q.limit;
  const end = offset + q.limit;
  const matches: { hash: string; stats: Stats }[] = [];
  let total = 0;
  const direction = q.order === 'asc' ? 1 : -1;
  function trim() {
    if (!key) return;
    matches.sort((a, b) => direction * (a.stats[key] - b.stats[key]));
    if (matches.length > end) matches.length = end;
  }

  // A swarm batch is one HMGET. Completed counts cost one HGET per hash.
  const size = needCompleted ? 512 : 2048;
  for (let i = 0; i < candidates.length; i += size) {
    const hashes = candidates.slice(i, i + size).map(row => row.infoHash);
    const batch = needCompleted
      ? await load(hashes, { scanSize: candidates.length })
      : await loadSwarms(hashes);
    for (const hash of hashes) {
      const stats = batch.get(hash)!;
      const completed = stats.completed ?? 0;
      if (stats.seeders < (q.minSeeders ?? 0) || stats.seeders > (q.maxSeeders ?? Infinity) ||
          stats.leechers < (q.minLeechers ?? 0) || stats.leechers > (q.maxLeechers ?? Infinity) ||
          completed < (q.minCompleted ?? 0) || completed > (q.maxCompleted ?? Infinity)) continue;
      total++;
      if (key || (total > offset && total <= end)) matches.push({ hash, stats: { ...stats, completed } });
    }
    // Later rows cannot push a discarded match back onto the page.
    if (key && matches.length >= 2 * end) trim();
  }
  trim();
  const page = key ? matches.slice(offset) : matches;
  const stats = new Map(page.map(row => [row.hash, row.stats]));
  if (!needCompleted && page.length) {
    const full = await load([...stats.keys()]);
    // Preserve the swarm counts used for sorting even if a publish intervened.
    for (const [hash, entry] of stats) entry.completed = full.get(hash)!.completed;
  }
  return { total, stats };
}
