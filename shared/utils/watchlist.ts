import { z } from 'zod';

/** Saved torrents and followed uploaders together, per member */
export const WATCHLIST_LIMIT = 1000;

export const watchTargetSchema = z.discriminatedUnion('targetType', [
  z.object({ targetType: z.literal('torrent'), targetId: z.string().regex(/^[a-f0-9]{40}$/i).transform((v) => v.toLowerCase()) }),
  z.object({ targetType: z.literal('uploader'), targetId: z.string().min(1).max(100) }),
]);
export type WatchType = z.infer<typeof watchTargetSchema>['targetType'];

const flag = z.enum(['0', '1']).optional().transform((v) => v === '1');
export const watchlistQuerySchema = z.object({
  type: z.enum(['torrent', 'uploader']).default('torrent'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(12),
  // "saved" is the order the member added them in
  sort: z.string().regex(/^(saved|name|uploader|size|seeders|leechers|completed|uploaded):(asc|desc)$/).default('saved:desc'),
  categoryId: z.string().max(100).optional(),
  onlyNew: flag,
  seeded: flag,
});

export const watchSeenSchema = z.object({
  types: z.array(z.enum(['torrent', 'uploader'])).min(1).max(2),
  at: z.iso.datetime(),
});

/** What a member has on their list: info hash or uploader id, to the row id */
export interface WatchedIds {
  torrent: Record<string, string>;
  uploader: Record<string, string>;
}

export interface SavedRow {
  infoHash: string;
  name: string;
  size: number;
  uploader: string | null;
  createdAt: Date;
  savedAt: Date;
}
interface Swarm { seeders: number; leechers: number; completed: number }

/** Orders a whole list in memory: it never exceeds WATCHLIST_LIMIT rows */
export function sortSaved<T extends SavedRow>(rows: T[], sort: string, stats: Map<string, Swarm>): T[] {
  const [field, order] = sort.split(':');
  const value = (row: T): number | string => {
    switch (field) {
      case 'name': return row.name;
      case 'uploader': return row.uploader ?? '';
      case 'size': return row.size;
      case 'uploaded': return row.createdAt.getTime();
      case 'seeders': case 'leechers': case 'completed': return stats.get(row.infoHash)?.[field] ?? 0;
      default: return row.savedAt.getTime();
    }
  };
  const sign = order === 'asc' ? 1 : -1;
  return rows
    .map((row) => ({ row, key: value(row) }))
    .sort((a, b) => sign * (typeof a.key === 'string' ? a.key.localeCompare(String(b.key)) : a.key - Number(b.key))
      || a.row.infoHash.localeCompare(b.row.infoHash))
    .map(({ row }) => row);
}
