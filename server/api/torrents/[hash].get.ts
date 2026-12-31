import { thanksSummary } from '../../utils/torrentSupport';
import { tokenExtras } from '../../utils/freeleechTokens';
import { tokenRunning } from '../../../shared/utils/freeleechTokens';
import { playableHash, playerSettings } from '../../media/policy';
import type { H3Event } from 'h3';
import { contentActor } from '../../utils/contentActor';
import { hasRolePermission } from '../../utils/memberRoles';
import { otherVersions } from '../../utils/releaseVersions';
import { canAccessTorrent, canDownloadTorrent, isStaffActor } from '../../../shared/utils/contentRights';
import { commentQuotes } from '../../utils/replies';
import { importedIds } from '../../federation/catalog';
import { db, schema } from '../../db';
import { COMMENTS_PER_PAGE, listPage } from '~~/shared/utils/listPages';
import { count, eq, sql } from 'drizzle-orm';
import { getPeers, getStats } from '../../redis/cache';
import { validateParam, infoHashSchema } from '../../utils/schemas';

// Compile this large relational query once, never its rows. The comments come
// all together, or one page at a time.
const detailQuery = (paged: boolean) => db.query.torrents.findFirst({
  where: eq(schema.torrents.infoHash, sql.placeholder('infoHash')),
  // Raw .torrent blob embeds the uploader's announce URL (passkey)
  columns: { torrentData: false },
  extras: (torrent) => ({
    ...tokenExtras(torrent),
    thanks: thanksSummary(torrent.id),
  }),
  with: {
    category: true,
    uploader: { columns: { id: true, username: true } },
    torrentTags: { with: { tag: true } },
    comments: {
      with: { author: { columns: { id: true, username: true } } },
      orderBy: (c, { desc }) => [desc(c.createdAt), desc(c.id)],
      ...(paged && { limit: sql.placeholder('limit'), offset: sql.placeholder('offset') }),
    },
  },
});
const detail = detailQuery(false).prepare('torrent_detail');
const detailPage = detailQuery(true).prepare('torrent_detail_page');

export default defineEventHandler((event) =>
  readTorrent(event, () => validateParam(event, 'hash', infoHashSchema), getQuery(event).commentsPage));

/** A torrent for the member of this request, from its route or while the page renders */
export async function readTorrent(event: H3Event, readHash: () => string, value: unknown) {
  // Require authentication
  const { user } = await requireAuthSession(event);
  const actor = contentActor(event, user);

  // Validate info hash parameter
  const infoHash = readHash();

  const slice = listPage(value, COMMENTS_PER_PAGE);

  // Get torrent from DB
  const torrent = value == null
    ? await detail.execute({ infoHash, userId: user.id })
    : await detailPage.execute({ infoHash, userId: user.id, limit: slice.limit, offset: slice.offset });

  // Staff retain access to the moderation record after withdrawal.
  if (!torrent || (!isStaffActor(user) && !canAccessTorrent(user, torrent))) {
    throw createError({
      statusCode: 404,
      message: 'Torrent not found',
    });
  }

  // Get live data from Redis
  const [stats, peers, total, versions, imported, quotes] = await Promise.all([
    getStats(infoHash),
    getPeers(infoHash),
    value == null ? undefined : db.select({ n: count() }).from(schema.torrentComments)
      .where(eq(schema.torrentComments.torrentId, torrent.id)),
    torrent.isApproved && torrent.isActive ? otherVersions(torrent, actor) : [],
    importedIds(db, [torrent]),
    commentQuotes(torrent.comments, value == null ? undefined : slice.limit),
  ]);

  // Extract tags from torrentTags relation
  const tags = torrent.torrentTags?.map((tt) => tt.tag) || [];

  const canDownload = canDownloadTorrent(actor, torrent);
  const { storageHold, tokenBalance, tokenUntil, ...publicTorrent } = torrent;
  return {
    ...publicTorrent,
    comments: torrent.comments.map((comment) => ({ ...comment, quote: comment.replyTo ? quotes.get(comment.replyTo) : undefined })),
    playerEnabled: canDownload && playableHash(infoHash) && torrent.isActive && torrent.isApproved && (await playerSettings(false)).enabled
      && await hasRolePermission(user, 'canWatch'),
    canDownload,
    strictHold: isStaffActor(user) && !!storageHold,
    federated: imported.has(torrent.id),
    freeleechToken: { balance: tokenBalance ?? 0, expiresAt: tokenRunning(tokenUntil) ? tokenUntil : null },
    versions,
    ...(total && { commentPagination: slice.pagination(total[0]?.n ?? 0) }),
    tags,
    torrentTags: undefined, // Remove the junction table data
    stats: {
      seeders: stats.seeders,
      leechers: stats.leechers,
      completed: stats.completed,
    },
    // Only expose anonymized peer data - no raw IPs
    peers: peers.map((p) => ({
      id: p.ipHash, // Use hashed IP as identifier
      port: p.port,
      isSeeder: p.isSeeder,
      uploaded: p.uploaded,
      downloaded: p.downloaded,
      lastSeen: new Date(p.updatedAt).toISOString(),
    })),
  };
}
