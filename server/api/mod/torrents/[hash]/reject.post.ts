import { db, schema } from '~~/server/db';
import { requireModeratorSession } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { and, eq } from 'drizzle-orm';
import { invalidateTrackerTorrents } from '~~/server/tracker/client';
import { deletePosters } from '../../../../utils/poster';

export default defineEventHandler(async (event) => {
  const session = await requireModeratorSession(event);

  const hash = getRouterParam(event, 'hash');
  const body = await readBody(event);

  if (!hash) {
    throw createError({
      statusCode: 400,
      message: 'Torrent hash is required',
    });
  }

  // Only pending torrents can be rejected: approved ones go through delete
  const [deletedTorrent] = await db
    .delete(schema.torrents)
    .where(
      and(
        eq(schema.torrents.infoHash, hash.toLowerCase()),
        eq(schema.torrents.isApproved, false)
      )
    )
    .returning({
      id: schema.torrents.id,
      name: schema.torrents.name,
      uploaderId: schema.torrents.uploaderId,
      poster: schema.torrents.poster,
      banner: schema.torrents.banner,
    });
  await deletePosters([deletedTorrent?.poster, deletedTorrent?.banner]);

  if (!deletedTorrent) {
    throw createError({
      statusCode: 404,
      message: 'Pending torrent not found',
    });
  }

  await logAdminAction(event, session.user, {
    action: 'torrent.reject',
    targetType: 'torrent',
    targetId: hash.toLowerCase(),
    summary: `Rejected and deleted the pending torrent "${deletedTorrent.name}"`,
    metadata: {
      uploaderId: deletedTorrent.uploaderId,
      reason: typeof body?.reason === 'string' && body.reason ? body.reason.slice(0, 500) : null,
    },
  });

  // Also delete associated stats
  await db
    .delete(schema.torrentStats)
    .where(eq(schema.torrentStats.infoHash, hash.toLowerCase()));

  // Tracker caches the row for a few seconds
  invalidateTrackerTorrents();

  return {
    success: true,
    message: 'Torrent rejected and deleted',
    reason:
      typeof body?.reason === 'string' && body.reason
        ? body.reason.slice(0, 500)
        : 'No reason provided',
  };
});
