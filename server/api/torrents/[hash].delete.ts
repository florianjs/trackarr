import { lockRoleRules, refreshMemberRoles } from '~~/server/utils/memberRoles';
/**
 * DELETE /api/torrents/:hash
 * Delete a torrent from the tracker
 * Owner, moderator, or admin can delete
 */
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { torrents } from '../../db/schema';
import { redis } from '../../redis/client';
import { requireAuthSession } from '../../utils/adminAuth';
import { ownedOrStaff } from '../../utils/torrentOwner';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { invalidateTrackerTorrent } from '~~/server/tracker/client';
import { logAdminAction } from '~~/server/utils/adminLog';
import { deletePosters } from '../../utils/poster';

export default defineEventHandler(async (event) => {
  // Rate limit mutations
  await rateLimit(event, RATE_LIMITS.mutation);

  // Require authentication
  const { user } = await requireAuthSession(event);

  const hash = getRouterParam(event, 'hash');

  if (!hash) {
    throw createError({
      statusCode: 400,
      message: 'Missing info hash',
    });
  }

  const infoHash = hash.toLowerCase();

  // Check if torrent exists
  const existing = await db.query.torrents.findFirst({
    where: eq(torrents.infoHash, infoHash),
  });

  if (!existing) {
    throw createError({
      statusCode: 404,
      message: 'Torrent not found',
    });
  }

  // Check permissions: owner, moderator, or admin
  const isOwner = existing.uploaderId === user.id;
  const canDelete = isOwner || user.isAdmin || user.isModerator;

  if (!canDelete) {
    throw createError({
      statusCode: 403,
      message: 'You do not have permission to delete this torrent',
    });
  }

  // Delete from PostgreSQL
  // The poster read back from the deleted row: panic mode may have unlinked it
  const deleted = await db.transaction(async tx => {
    await lockRoleRules(tx);
    const rows = await tx
      .delete(torrents)
      .where(and(eq(torrents.infoHash, infoHash), ownedOrStaff(user)))
      .returning({ uploaderId: torrents.uploaderId, poster: torrents.poster, banner: torrents.banner });
    if (!rows.length) {
      throw createError({ statusCode: 403, message: 'You do not have permission to delete this torrent' });
    }
    await refreshMemberRoles(tx, rows.map(row => row.uploaderId));
    return rows;
  });
  await deletePosters(deleted.flatMap((t) => [t.poster, t.banner]));

  // A staff member removing someone else's torrent goes to the audit log
  if (!isOwner) {
    await logAdminAction(event, user, {
      action: 'torrent.delete',
      targetType: 'torrent',
      targetId: infoHash,
      summary: `Deleted torrent "${existing.name}"`,
      metadata: { uploaderId: existing.uploaderId },
    });
  }

  // Delete from Redis cache
  try {
    await redis.del(`stats:${infoHash}`);
  } catch {
    // Redis errors are non-fatal
  }

  // Tracker caches the row for a few seconds and holds the swarm in memory
  invalidateTrackerTorrent(infoHash);

  return {
    success: true,
    message: 'Torrent deleted',
    data: {
      infoHash,
      name: existing.name,
    },
  };
});
