import { and, eq, isNull, ne, or } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { changeBonusPoints, requireBonusEnabled } from '../../../utils/bonus';
import { loadBountyFor, stateChanged } from '../../../utils/bounties';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';

/**
 * POST /api/bounties/:id/accept
 * Requester or staff confirms the proposed torrent; the pot goes to its
 * uploader. Never accepted by the uploader themselves: a staff member who
 * proposed their own torrent needs the requester or another staff member.
 */
export default defineEventHandler(async (event) => {
  await requireBonusEnabled();
  const { bounty, user } = await loadBountyFor(event, 'accept');
  await rateLimit(event, RATE_LIMITS.mutation);

  await db.transaction(async (tx) => {
    const [filled] = await tx
      .update(schema.bounties)
      .set({ status: 'filled', filledAt: new Date() })
      .where(
        and(
          eq(schema.bounties.id, bounty.id),
          eq(schema.bounties.status, 'claimed'),
          // Whatever was proposed since the check above (rejected, then
          // filled again), the one accepting is never the one paid
          or(isNull(schema.bounties.filledById), ne(schema.bounties.filledById, user.id))
        )
      )
      .returning({
        filledById: schema.bounties.filledById,
        totalPoints: schema.bounties.totalPoints,
      });
    if (!filled) stateChanged();

    if (filled.filledById && filled.totalPoints > 0) {
      await changeBonusPoints(tx, {
        userId: filled.filledById,
        amount: filled.totalPoints,
        type: 'bounty_reward',
        description: bounty.title,
        refId: bounty.id,
      });
    }
  });

  return { success: true };
});
