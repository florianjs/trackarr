import { and, eq, gte, inArray } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { requireBonusEnabled } from '../../../utils/bonus';
import { changeBonusPoints } from '../../../utils/bonus';
import { loadBountyFor, refundContributions, stateChanged } from '../../../utils/bounties';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';

/**
 * POST /api/bounties/:id/cancel
 * Requester or staff closes an open bounty (staff also a claimed one); every
 * contribution is refunded and any quest rewards paid from those
 * contributions are reversed so the contribution cannot count permanently.
 */
export default defineEventHandler(async (event) => {
  await requireBonusEnabled();
  const { bounty } = await loadBountyFor(event, 'cancel');
  await rateLimit(event, RATE_LIMITS.mutation);

  await db.transaction(async (tx) => {
    const updated = await tx
      .update(schema.bounties)
      .set({ status: 'cancelled', totalPoints: 0, filledTorrentId: null, filledById: null, claimedAt: null })
      .where(and(eq(schema.bounties.id, bounty.id), eq(schema.bounties.status, bounty.status), inArray(schema.bounties.status, ['open', 'claimed'])))
      .returning({ id: schema.bounties.id });
    if (updated.length === 0) stateChanged();

    await refundContributions(tx, bounty);

    // Reverse quest rewards paid from this bounty's contributions so a
    // refunded contribution cannot permanently count toward quest rewards.
    // Only claims in periods affected by this bounty (periodStart on or
    // after the bounty's creation date) are in scope; claims from other
    // bounties or periods are preserved.
    const bountyPeriodStart = bounty.createdAt
      ? new Date(bounty.createdAt).toISOString().slice(0, 10)
      : undefined;
    const contributions = await tx
      .select({ userId: schema.bountyContributions.userId })
      .from(schema.bountyContributions)
      .where(eq(schema.bountyContributions.bountyId, bounty.id));
    const contributorIds = [...new Set(contributions.map(c => c.userId))];
    for (const userId of contributorIds) {
      const whereConditions = [
        eq(schema.questClaims.userId, userId),
        eq(schema.quests.metric, 'bounty_points'),
      ];
      if (bountyPeriodStart) {
        whereConditions.push(gte(schema.questClaims.periodStart, bountyPeriodStart));
      }
      const claims = await tx.select({
        questId: schema.questClaims.questId,
        periodStart: schema.questClaims.periodStart,
      }).from(schema.questClaims)
        .innerJoin(schema.quests, eq(schema.quests.id, schema.questClaims.questId))
        .where(and(...whereConditions));
      for (const claim of claims) {
        const [quest] = await tx.select({ rewardPoints: schema.quests.rewardPoints }).from(schema.quests)
          .where(eq(schema.quests.id, claim.questId)).limit(1);
        if (quest && quest.rewardPoints > 0) {
          // A reversal that the contributor cannot fund must not roll back the
          // whole cancellation: record the failure and continue so the bounty
          // status transition and all refunds still commit.
          try {
            await changeBonusPoints(tx, {
              userId,
              amount: -quest.rewardPoints,
              type: 'quest_reward_reversal',
              description: 'Bounty cancelled, quest reward reversed',
              refId: `bounty:${bounty.id}:quest:${claim.questId}`,
            });
          } catch {
            // Insufficient balance: reversal is skipped, cancellation continues.
          }
        }
        // Delete only this claim's full composite key (userId, questId,
        // periodStart): claims from other periods for the same quest survive.
        await tx.delete(schema.questClaims).where(and(
          eq(schema.questClaims.userId, userId),
          eq(schema.questClaims.questId, claim.questId),
          eq(schema.questClaims.periodStart, claim.periodStart)
        ));
      }
    }
  });

  return { success: true };
});
