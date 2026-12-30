import { and, desc, inArray } from 'drizzle-orm';
import { schema } from '../../db';
import { getStatsMany } from '../../redis/cache';
import { catalogPage } from '../../utils/catalogPage';
import { categoryBranch } from '../../utils/categoryBranch';
import { versionCounts } from '../../utils/releaseVersions';
import { validateQuery } from '../../utils/schemas';
import { requireWatchlistEnabled, followedUploaders, latestUploads, savedTorrents, visibleTo } from '../../utils/watchlist';
import { sortSaved, watchlistQuerySchema } from '../../../shared/utils/watchlist';
import { contentActor } from '../../utils/contentActor';
import { canDownloadTorrent } from '../../../shared/utils/contentRights';

/**
 * GET /api/watchlist
 * The signed-in member's own list, one tab at a time. `at` is sent back to
 * /api/watchlist/seen when they leave, so uploads published meanwhile stay new.
 */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  const actor = contentActor(event, user);
  await requireWatchlistEnabled();
  const query = validateQuery(event, watchlistQuerySchema);
  const at = new Date().toISOString();
  setHeader(event, 'Cache-Control', 'private, no-store');

  const [saved, followed] = await Promise.all([savedTorrents(user), followedUploaders(user.id)]);
  const counts = {
    torrents: saved.length,
    newTorrents: saved.filter((row) => row.isNew).length,
    uploaders: followed.length,
    newUploads: followed.reduce((sum, row) => sum + row.newUploads, 0),
  };
  const offset = (query.page - 1) * query.limit;
  const pagination = (total: number) => ({
    page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit),
  });

  if (query.type === 'uploader') {
    const matching = query.onlyNew ? followed.filter((row) => row.newUploads > 0) : followed;
    const page = matching.slice(offset, offset + query.limit);
    const open = page.filter((row) => !row.hidden).map((row) => row.id);
    const uploads = open.length ? await latestUploads(open) : [];
    return {
      type: query.type, at, counts, pagination: pagination(matching.length), torrents: [],
      uploaders: page.map((row) => ({
        ...row,
        avatarUrl: row.hidden ? null : row.avatarUrl,
        latest: uploads.filter((upload) => upload.watchId === row.id).map(({ watchId: _, ...upload }) => upload),
      })),
    };
  }

  const branch = query.categoryId ? new Set(await categoryBranch(query.categoryId)) : null;
  let matching = saved.filter((row) =>
    (!query.onlyNew || row.isNew) && (!branch || (row.categoryId !== null && branch.has(row.categoryId))));
  const live = query.seeded || /^(seeders|leechers|completed):/.test(query.sort);
  const allStats = live ? await getStatsMany(matching.map((row) => row.infoHash)) : new Map();
  if (query.seeded) matching = matching.filter((row) => (allStats.get(row.infoHash)?.seeders ?? 0) > 0);

  const page = sortSaved(matching, query.sort, allStats).slice(offset, offset + query.limit);
  const hashes = page.map((row) => row.infoHash);
  const rows = hashes.length
    ? await catalogPage(and(inArray(schema.torrents.infoHash, hashes), visibleTo(user)), desc(schema.torrents.createdAt), hashes.length, 0)
    : [];
  const [versions, stats] = await Promise.all([
    versionCounts(rows.filter((row) => row.isActive && row.isApproved)),
    live ? allStats : getStatsMany(hashes),
  ]);
  const byHash = new Map(rows.map((row) => [row.infoHash, row]));

  return {
    type: query.type, at, counts, pagination: pagination(matching.length), uploaders: [],
    torrents: page.flatMap(({ infoHash, isNew }) => {
      const row = byHash.get(infoHash);
      if (!row) return [];
      const { torrentTags, ...rest } = row;
      const { seeders = 0, leechers = 0, completed = 0 } = stats.get(infoHash) ?? {};
      return [{
        ...rest, isNew, versionCount: versions.get(infoHash),
        canDownload: canDownloadTorrent(actor, row),
        tags: torrentTags.map((row) => row.tag), stats: { seeders, leechers, completed },
      }];
    }),
  };
});
