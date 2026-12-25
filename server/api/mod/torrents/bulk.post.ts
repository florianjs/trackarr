import { lockRoleRules, refreshMemberRoles } from '~~/server/utils/memberRoles';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db, schema } from '~~/server/db';
import { redis } from '~~/server/redis/client';
import { requireModeratorSession } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { creditUploadBonus } from '~~/server/utils/bonus';
import { recordApprovedUpload } from '~~/server/utils/quests';
import { rateLimit, RATE_LIMITS } from '~~/server/utils/rateLimit';
import { validateBody } from '~~/server/utils/schemas';
import { invalidateTrackerTorrent, invalidateTrackerTorrents } from '~~/server/tracker/client';
import { torrentBulkSchema } from '~~/shared/utils/bulk';
import { deletePosters } from '../../../utils/poster';

/**
 * POST /api/mod/torrents/bulk
 * Approve, delete or recategorise a selection of torrents at once (staff).
 * Returns how many rows were really changed: already approved or already
 * deleted torrents are skipped.
 */
export default defineEventHandler(async (event) => {
  await rateLimit(event, RATE_LIMITS.mutation);
  const session = await requireModeratorSession(event);
  const body = await validateBody(event, torrentBulkSchema);
  const inSelection = inArray(schema.torrents.infoHash, body.infoHashes);

  switch (body.action) {
    case 'approve': {
      // One transaction per torrent, approval and upload bonus together: a
      // failed credit leaves that torrent pending (retry later), the rest go on
      let count = 0;
      let failed = 0;
      for (const infoHash of body.infoHashes) {
        try {
          const approved = await db.transaction(async (tx) => {
            await lockRoleRules(tx);
            const [row] = await tx
              .update(schema.torrents)
              .set({ isApproved: true, approvedAt: new Date() })
              .where(and(eq(schema.torrents.infoHash, infoHash), eq(schema.torrents.isApproved, false),
                isNull(schema.torrents.storageHold), eq(schema.torrents.isActive, true)))
              .returning({
                id: schema.torrents.id,
                infoHash: schema.torrents.infoHash,
                name: schema.torrents.name,
                uploaderId: schema.torrents.uploaderId,
              });
            if (row) {
              await creditUploadBonus(tx, row);
              await recordApprovedUpload(tx, row.uploaderId);
              await refreshMemberRoles(tx, [row.uploaderId]);
            }
            return !!row;
          });
          if (approved) count++;
        } catch (err) {
          failed++;
          console.error('[Bulk] Approval failed for', infoHash, err);
        }
      }
      invalidateTrackerTorrents();
      if (count > 0 || failed > 0) {
        await logAdminAction(event, session.user, {
          action: 'torrent.bulk.approve',
          targetType: 'torrent',
          summary: `Approved ${count} torrent${count === 1 ? '' : 's'} at once${failed ? ` (${failed} failed)` : ''}`,
          metadata: { count, failed, infoHashes: body.infoHashes },
        });
      }
      return { action: body.action, count, failed };
    }

    case 'delete': {
      const deleted = await db.transaction(async tx => {
        await lockRoleRules(tx);
        const rows = await tx
          .delete(schema.torrents)
          .where(inSelection)
          .returning({ uploaderId: schema.torrents.uploaderId, infoHash: schema.torrents.infoHash, poster: schema.torrents.poster, banner: schema.torrents.banner });
        await refreshMemberRoles(tx, rows.map(row => row.uploaderId));
        return rows;
      });
      await deletePosters(deleted.flatMap((t) => [t.poster, t.banner]));

      if (deleted.length) {
        try {
          await redis.del(...deleted.map((t) => `stats:${t.infoHash}`));
        } catch {
          // Redis errors are non-fatal, the stats expire on their own
        }
      }
      // The tracker caches rows for a few seconds and holds swarms in memory
      for (const t of deleted) invalidateTrackerTorrent(t.infoHash);
      if (deleted.length > 0) {
        await logAdminAction(event, session.user, {
          action: 'torrent.bulk.delete',
          targetType: 'torrent',
          summary: `Deleted ${deleted.length} torrent${deleted.length === 1 ? '' : 's'} at once`,
          metadata: { count: deleted.length, infoHashes: deleted.map((t) => t.infoHash) },
        });
      }
      return { action: body.action, count: deleted.length };
    }

    case 'category': {
      if (body.categoryId) {
        const category = await db.query.categories.findFirst({
          where: eq(schema.categories.id, body.categoryId),
          columns: { id: true },
        });
        if (!category) throw createError({ statusCode: 400, message: 'Invalid category' });
      }

      const updated = await db
        .update(schema.torrents)
        .set({ categoryId: body.categoryId })
        .where(inSelection)
        .returning({ id: schema.torrents.id });
      invalidateTrackerTorrents();
      if (updated.length > 0) {
        await logAdminAction(event, session.user, {
          action: 'torrent.bulk.category',
          targetType: 'torrent',
          summary: `Moved ${updated.length} torrent${updated.length === 1 ? '' : 's'} to ${body.categoryId ? 'another category' : 'no category'}`,
          metadata: { count: updated.length, categoryId: body.categoryId ?? null, infoHashes: body.infoHashes },
        });
      }
      return { action: body.action, count: updated.length };
    }
  }
});
