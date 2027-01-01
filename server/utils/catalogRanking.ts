import { counters } from '../../shared/utils/catalogFilters';
import type { torrentQuerySchema } from './schemas';

type Query = ReturnType<typeof torrentQuerySchema.parse>;
type Stats = Record<(typeof counters)[number], number>;
type Swarm = Pick<Stats, 'seeders' | 'leechers'> & { completed?: number };
/** `group` is set on merged releases, and equals `id` on the main one */
type Candidate = { infoHash: string; id?: string; createdAt?: Date; group?: string | null };
type Ranking = { total: number; rows: number; stats: Map<string, Stats> };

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

function inBounds(stats: Swarm, q: Query) {
  const completed = stats.completed ?? 0;
  return stats.seeders >= (q.minSeeders ?? 0) && stats.seeders <= (q.maxSeeders ?? Infinity) &&
    stats.leechers >= (q.minLeechers ?? 0) && stats.leechers <= (q.maxLeechers ?? Infinity) &&
    completed >= (q.minCompleted ?? 0) && completed <= (q.maxCompleted ?? Infinity);
}

// One row per merged group: the main release when its counters match, else the
// newest that does. Few releases are merged, so they are read up front, and the
// ranking keeps these counters: a fresher read could drop the chosen release.
async function mergedOnce(
  candidates: Candidate[], q: Query, read: (hashes: string[]) => Promise<Map<string, Swarm>>,
) {
  const merged = candidates.filter(row => row.group);
  if (!merged.length) return { candidates, hidden: 0 };
  const stats = await read(merged.map(row => row.infoHash));
  const shown = new Map<string, Candidate>();
  let matching = 0;
  for (const row of merged) {
    if (!inBounds(stats.get(row.infoHash)!, q)) continue;
    matching++;
    const best = shown.get(row.group!);
    if (!best || row.id === row.group ||
        (best.id !== best.group && (row.createdAt ?? 0) > (best.createdAt ?? 0))) shown.set(row.group!, row);
  }
  return {
    candidates: candidates.filter(row => !row.group || shown.get(row.group) === row),
    hidden: matching - shown.size,
    stats,
  };
}

// Input is already in deterministic SQL order. Keep that order for equal counters.
export async function rankCatalog(
  candidates: Candidate[], q: Query,
  load: (hashes: string[], options?: { scanSize: number }) => Promise<Map<string, Stats>>,
  loadSwarms?: (hashes: string[]) => Promise<Map<string, Swarm>>,
  loadCompleted?: (hashes: string[]) => Promise<number[]>,
): Promise<Ranking> {
  const key = counters.find(k => k === q.sortBy);
  const needCompleted = !loadSwarms || key === 'completed' || q.minCompleted != null || q.maxCompleted != null;
  // Keep the normal stats cache for catalogues that fit. On oversized scans,
  // defer swarm reads until we know the page if no filter or sort needs them.
  const deferSwarms = candidates.length > 100_000 && needCompleted && loadSwarms && loadCompleted &&
    key !== 'seeders' && key !== 'leechers' && q.minSeeders == null && q.maxSeeders == null &&
    q.minLeechers == null && q.maxLeechers == null;
  if (deferSwarms) {
    load = async hashes => {
      const completed = await loadCompleted(hashes);
      return new Map(hashes.map((hash, i) => [hash, { seeders: 0, leechers: 0, completed: completed[i]! }]));
    };
  }
  const once = await mergedOnce(candidates, q, needCompleted ? load : loadSwarms!);
  candidates = once.candidates;
  const offset = (q.page - 1) * q.limit;
  const end = offset + q.limit;
  const matches: { hash: string; stats: Stats }[] = [];
  let rows = 0;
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
      const stats = once.stats?.get(hash) ?? batch.get(hash)!;
      const completed = stats.completed ?? 0;
      if (!inBounds(stats, q)) continue;
      rows++;
      if (key || (rows > offset && rows <= end)) matches.push({ hash, stats: { ...stats, completed } });
    }
    // Later rows cannot push a discarded match back onto the page.
    if (key && matches.length >= 2 * end) trim();
  }
  trim();
  const page = key ? matches.slice(offset) : matches;
  const stats = new Map(page.map(row => [row.hash, row.stats]));
  if (deferSwarms && page.length) {
    const swarms = await loadSwarms([...stats.keys()]);
    for (const [hash, entry] of stats) {
      const swarm = swarms.get(hash)!;
      entry.seeders = swarm.seeders;
      entry.leechers = swarm.leechers;
    }
  } else if (!needCompleted && page.length) {
    const full = await load([...stats.keys()]);
    // Preserve the swarm counts used for sorting even if a publish intervened.
    for (const [hash, entry] of stats) entry.completed = full.get(hash)!.completed;
  }
  return { total: rows + once.hidden, rows, stats };
}
