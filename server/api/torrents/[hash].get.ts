import { otherVersions } from '../../utils/releaseVersions';
import { db, schema } from '../../db';
import { listPage } from '~~/shared/utils/listPages';
import { count, eq } from 'drizzle-orm';
import { getPeers, getStats } from '../../redis/cache';
import { validateParam, infoHashSchema } from '../../utils/schemas';

export default defineEventHandler(async (event) => {
  // Require authentication
  const { user } = await requireAuthSession(event);

  // Validate info hash parameter
  const infoHash = validateParam(event, 'hash', infoHashSchema);

  const value = getQuery(event).commentsPage;
  const slice = listPage(value, 15);

  // Get torrent from DB
  const torrent = await db.query.torrents.findFirst({
    where: (t, { eq }) => eq(t.infoHash, infoHash),
    // Raw .torrent blob embeds the uploader's announce URL (passkey)
    columns: { torrentData: false },
    with: {
      category: true,
      uploader: { columns: { id: true, username: true } },
      torrentTags: {
        with: {
          tag: true,
        },
      },
      comments: {
        with: {
          author: {
            columns: {
              id: true,
              username: true,
            },
          },
        },
        orderBy: (c, { desc }) => [desc(c.createdAt), desc(c.id)],
        ...(value != null && { limit: slice.limit, offset: slice.offset }),
      },
    },
  });

  const canView =
    torrent &&
    (torrent.isApproved ||
      torrent.uploaderId === user.id ||
      user.isAdmin ||
      user.isModerator);

  if (!torrent || !canView) {
    throw createError({
      statusCode: 404,
      message: 'Torrent not found',
    });
  }

  // Get live data from Redis
  const [stats, peers, total, versions] = await Promise.all([
    getStats(infoHash),
    getPeers(infoHash),
    value == null ? undefined : db.select({ n: count() }).from(schema.torrentComments)
      .where(eq(schema.torrentComments.torrentId, torrent.id)),
    torrent.isApproved && torrent.isActive ? otherVersions(torrent) : [],
  ]);

  // Extract tags from torrentTags relation
  const tags = torrent.torrentTags?.map((tt) => tt.tag) || [];

  return {
    ...torrent,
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
});
