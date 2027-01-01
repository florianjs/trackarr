import type { H3Event } from 'h3';
import { torrentOwnerBulkSchema, torrentOwnerSchema } from '../../shared/utils/bulk';
import { requireAdminSession } from './adminAuth';
import { recordAdminActions } from './adminLog';
import { parseGrantTarget } from './grantTarget';
import { rateLimit, RATE_LIMITS } from './rateLimit';
import { infoHashSchema, validateBody, validateParam } from './schemas';
import { transferTorrents } from './torrentOwner';
import { invalidateTrackerTorrentCache } from '../tracker/client';

export async function changeTorrentOwner(event: H3Event, mode: 'single' | 'bulk') {
  const session = await requireAdminSession(event);
  await rateLimit(event, RATE_LIMITS.admin);
  const { user, infoHashes } = mode === 'bulk'
    ? await validateBody(event, torrentOwnerBulkSchema)
    : {
        infoHashes: validateParam(event, 'hash', infoHashSchema).toLowerCase(),
        ...await validateBody(event, torrentOwnerSchema),
      };

  const target = parseGrantTarget(user);
  if (!target) throw createError({ statusCode: 400, message: 'Enter a username or a user ID' });

  const { uploader, transfers, skipped } = await transferTorrents(infoHashes, target, (tx, changes) =>
    recordAdminActions(tx, event, session.user, changes.map(({ infoHash, name, from, to }) => ({
      action: 'torrent.transfer',
      targetType: 'torrent',
      targetId: infoHash,
      summary: `Moved the torrent "${name}" from ${from?.username ?? 'nobody'} to ${to.username}`,
      metadata: { fromUserId: from?.id ?? null, toUserId: to.id },
    }))));

  // The tracker lets the uploader seed a pending torrent and skip the ratio check
  for (const { infoHash } of transfers) invalidateTrackerTorrentCache(infoHash);

  return { success: true, uploader, count: transfers.length, skipped };
}
