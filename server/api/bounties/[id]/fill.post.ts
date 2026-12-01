import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../../../db';
import { requireBonusEnabled } from '../../../utils/bonus';
import { loadBountyFor, stateChanged } from '../../../utils/bounties';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { infoHashSchema, validateBody } from '../../../utils/schemas';
import { fillRefusal, type FillRefusal } from '../../../../shared/utils/bounties';

const fillSchema = z.object({ infoHash: infoHashSchema });

const FILL_REFUSALS: Record<FillRefusal, string> = {
  'own-request': 'The requester cannot fill their own bounty',
  'not-uploader': 'Only the uploader of a torrent, the requester or staff can propose it',
  rejected: 'This torrent was already refused for this bounty',
};

/**
 * POST /api/bounties/:id/fill
 * Propose an approved torrent as the answer: its uploader proposes it, or the
 * requester or staff on their behalf. The uploader gets the reward once the
 * requester (or staff) accepts.
 */
export default defineEventHandler(async (event) => {
  await requireBonusEnabled();
  const { bounty, actor } = await loadBountyFor(event, 'fill');
  await rateLimit(event, RATE_LIMITS.mutation);
  const { infoHash } = await validateBody(event, fillSchema);

  const torrent = await db.query.torrents.findFirst({
    where: eq(schema.torrents.infoHash, infoHash.toLowerCase()),
    columns: { id: true, uploaderId: true, isApproved: true, isActive: true },
  });
  if (!torrent || !torrent.isApproved || !torrent.isActive || !torrent.uploaderId) {
    throw createError({ statusCode: 400, message: 'Torrent not found or not approved' });
  }

  // Who may propose which torrent: shared/utils/bounties.ts
  const refusal = fillRefusal(bounty, { id: torrent.id, uploaderId: torrent.uploaderId }, actor);
  if (refusal) {
    throw createError({
      statusCode: refusal === 'own-request' ? 400 : 403,
      message: FILL_REFUSALS[refusal],
    });
  }

  // Same rule at write time: the torrent may have been refused since the
  // bounty was read. The requester and staff may propose it again.
  const decides = actor.isStaff || actor.userId === bounty.requesterId;
  const updated = await db
    .update(schema.bounties)
    .set({
      status: 'claimed',
      filledTorrentId: torrent.id,
      filledById: torrent.uploaderId,
      claimedAt: new Date(),
    })
    .where(
      and(
        eq(schema.bounties.id, bounty.id),
        eq(schema.bounties.status, 'open'),
        decides ? undefined : sql`not (${torrent.id} = any(${schema.bounties.rejectedTorrentIds}))`
      )
    )
    .returning({ id: schema.bounties.id });
  if (updated.length === 0) stateChanged();

  return { success: true };
});
