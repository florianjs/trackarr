import { z } from 'zod';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { recordAdminAction } from '~~/server/utils/adminLog';
import { parseGrantTarget } from '~~/server/utils/grantTarget';
import { rateLimit, RATE_LIMITS } from '~~/server/utils/rateLimit';
import { infoHashSchema, validateBody, validateParam } from '~~/server/utils/schemas';
import { transferTorrent } from '~~/server/utils/torrentOwner';
import { invalidateTrackerTorrentCache } from '~~/server/tracker/client';

const ownerSchema = z.object({ user: z.string().trim().min(1).max(100) });

/**
 * PUT /api/admin/torrents/:hash/owner
 * Move a torrent to another member, named by username or user ID
 */
export default defineEventHandler(async (event) => {
  await rateLimit(event, RATE_LIMITS.mutation);
  const session = await requireAdminSession(event);
  const infoHash = validateParam(event, 'hash', infoHashSchema).toLowerCase();
  const { user } = await validateBody(event, ownerSchema);

  const target = parseGrantTarget(user);
  if (!target) throw createError({ statusCode: 400, message: 'Enter a username or a user ID' });

  const { to } = await transferTorrent(infoHash, target, (tx, { name, from, to }) =>
    recordAdminAction(tx, event, session.user, {
      action: 'torrent.transfer',
      targetType: 'torrent',
      targetId: infoHash,
      summary: `Moved the torrent "${name}" from ${from?.username ?? 'nobody'} to ${to.username}`,
      metadata: { fromUserId: from?.id ?? null, toUserId: to.id },
    }));

  // The tracker lets the uploader seed a pending torrent and skip the ratio check
  invalidateTrackerTorrentCache(infoHash);

  return { success: true, uploader: to };
});
