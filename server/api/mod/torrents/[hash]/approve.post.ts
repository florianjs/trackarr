import { lockRoleRules, refreshMemberRoles } from '~~/server/utils/memberRoles';
import { db, schema } from '~~/server/db';
import { requireModeratorSession } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { creditUploadBonus } from '~~/server/utils/bonus';
import { recordApprovedUpload } from '~~/server/utils/quests';
import { and, eq, isNull } from 'drizzle-orm';
import { invalidateTrackerTorrents } from '~~/server/tracker/client';

export default defineEventHandler(async (event) => {
  const session = await requireModeratorSession(event);

  const hash = getRouterParam(event, 'hash');

  if (!hash) {
    throw createError({
      statusCode: 400,
      message: 'Torrent hash is required',
    });
  }

  // Approve and pay the upload bonus together: if the credit fails, the
  // torrent stays pending and the approval can be retried
  const approvedTorrent = await db.transaction(async (tx) => {
    await lockRoleRules(tx);
    const [row] = await tx
      .update(schema.torrents)
      .set({ isApproved: true, approvedAt: new Date() })
      .where(and(eq(schema.torrents.infoHash, hash.toLowerCase()), eq(schema.torrents.isActive, true),
        eq(schema.torrents.isApproved, false), isNull(schema.torrents.storageHold)))
      .returning({
        id: schema.torrents.id,
        infoHash: schema.torrents.infoHash,
        name: schema.torrents.name,
        isApproved: schema.torrents.isApproved,
        uploaderId: schema.torrents.uploaderId,
      });
    if (row) {
      await creditUploadBonus(tx, row);
      await recordApprovedUpload(tx, row.uploaderId);
      await refreshMemberRoles(tx, [row.uploaderId]);
    }
    return row;
  });

  if (!approvedTorrent) {
    throw createError({
      statusCode: 404,
      message: 'Torrent not found',
    });
  }

  // Tracker caches the row for a few seconds
  invalidateTrackerTorrents();

  await logAdminAction(event, session.user, {
    action: 'torrent.approve',
    targetType: 'torrent',
    targetId: approvedTorrent.infoHash,
    summary: `Approved the torrent "${approvedTorrent.name}"`,
    metadata: { uploaderId: approvedTorrent.uploaderId },
  });

  return {
    success: true,
    message: 'Torrent approved',
    torrent: approvedTorrent,
  };
});
