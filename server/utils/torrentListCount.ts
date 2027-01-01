import { TtlCache } from './ttlCache';

/**
 * Matching torrents and visible rows for pagination.
 *
 * Counting every row that matches on each page costs as much as the page
 * itself and more as the site grows (40 to 66 ms at 200,000 torrents, 70 % of
 * the database time of browsing in the December 2026 load audit). The part
 * every member shares is kept for a short while: a total a few seconds late
 * only moves the last page number. What depends on the viewer (their own
 * torrents waiting for approval) is counted apart, on an index.
 */
export const LIST_COUNT_TTL_MS = 30_000;

// Search terms are free text: bounded, oldest key dropped first
export const listCounts = new TtlCache<string, { total: number; rows: number }>(LIST_COUNT_TTL_MS, 2_000);

export interface ListCountFilters {
  /** Search terms, or the info hash searched for */
  terms: string[];
  /** Category and its subcategories */
  categoryIds: string[];
  /** Staff view of the approval queue */
  pendingOnly: boolean;
  /** Staff count every torrent, members only the approved ones */
  staff: boolean;
}

/** Same filters, same key: case and order do not matter (ILIKE, OR) */
export function listCountKey(filters: ListCountFilters): string {
  return JSON.stringify([
    filters.staff ? 1 : 0,
    filters.pendingOnly ? 1 : 0,
    [...new Set(filters.terms.map((term) => term.toLowerCase()))].sort(),
    [...new Set(filters.categoryIds)].sort(),
  ]);
}
