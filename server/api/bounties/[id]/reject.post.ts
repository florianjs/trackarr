import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { requireBonusEnabled } from '../../../utils/bonus';
import { loadBountyFor, stateChanged } from '../../../utils/bounties';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';

/**
 * POST /api/bounties/:id/reject
 * Requester or staff refuses the proposed torrent; the bounty reopens. The
 * torrent is remembered: its uploader cannot propose it again, so a bounty
 * cannot be kept frozen by resubmitting what was refused.
 */
export default defineEventHandler(async (event) => {
  await requireBonusEnabled();
  const { bounty } = await loadBountyFor(event, 'reject');
  await rateLimit(event, RATE_LIMITS.mutation);

  const b = schema.bounties;
  const updated = await db
    .update(b)
    .set({
      status: 'open',
      filledTorrentId: null,
      filledById: null,
      claimedAt: null,
      // Reads the row as it was: the torrent being refused, once
      rejectedTorrentIds: sql`case
        when ${b.filledTorrentId} is null or ${b.filledTorrentId} = any(${b.rejectedTorrentIds}) then ${b.rejectedTorrentIds}
        else array_append(${b.rejectedTorrentIds}, ${b.filledTorrentId})
      end`,
    })
    .where(and(eq(b.id, bounty.id), eq(b.status, 'claimed')))
    .returning({ id: schema.bounties.id });
  if (updated.length === 0) stateChanged();

  return { success: true };
});
