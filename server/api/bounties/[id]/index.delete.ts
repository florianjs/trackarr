import { and, eq } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { loadBountyFor, refundContributions, stateChanged } from '../../../utils/bounties';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { logAdminAction } from '../../../utils/adminLog';

/**
 * DELETE /api/bounties/:id
 * Staff remove a bounty (spam, duplicate). Points still held by an open or
 * claimed bounty go back to the contributors; a filled one was already paid.
 */
export default defineEventHandler(async (event) => {
  const { bounty, user } = await loadBountyFor(event, 'delete');
  await rateLimit(event, RATE_LIMITS.mutation);

  await db.transaction(async (tx) => {
    // Lock the row in the state we checked: a fill accepted meanwhile pays
    // out first. Refund before deleting: contributions go with the row.
    const [locked] = await tx
      .select({ id: schema.bounties.id })
      .from(schema.bounties)
      .where(and(eq(schema.bounties.id, bounty.id), eq(schema.bounties.status, bounty.status)))
      .for('update');
    if (!locked) stateChanged();

    if (bounty.status === 'open' || bounty.status === 'claimed') {
      await refundContributions(tx, bounty);
    }
    await tx.delete(schema.bounties).where(eq(schema.bounties.id, bounty.id));
  });

  await logAdminAction(event, user, {
    action: 'bounty.delete',
    targetType: 'bounty',
    targetId: bounty.id,
    summary: `Deleted bounty "${bounty.title}"`,
    metadata: { requesterId: bounty.requesterId, status: bounty.status },
  });

  return { success: true };
});
