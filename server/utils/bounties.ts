import type { H3Event } from 'h3';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db';
import { canBountyAction, changeBonusPoints, type BountyAction, type Tx } from './bonus';
import { validateParam, uuidSchema } from './schemas';

/**
 * Load a bounty and check the current user may perform `action` on it.
 * State is re-checked with conditional updates inside each handler's
 * transaction; this gives early, readable errors.
 */
export async function loadBountyFor(event: H3Event, action: BountyAction) {
  const session = await requireAuthSession(event);
  const id = validateParam(event, 'id', uuidSchema);

  const bounty = await db.query.bounties.findFirst({
    where: eq(schema.bounties.id, id),
  });
  if (!bounty) {
    throw createError({ statusCode: 404, message: 'Bounty not found' });
  }

  const actor = {
    userId: session.user.id,
    isStaff: session.user.isAdmin || session.user.isModerator,
  };
  // Said plainly rather than as a state conflict: the fill is fine, the
  // person accepting it is not
  if (action === 'accept' && bounty.status === 'claimed' && bounty.filledById === actor.userId) {
    throw createError({
      statusCode: 403,
      message: 'You cannot accept a fill that pays you: the requester or another staff member must',
    });
  }
  if (!canBountyAction(bounty, action, actor)) {
    throw createError({
      statusCode: 409,
      message: `Cannot ${action} this bounty in its current state`,
    });
  }

  return { bounty, user: session.user, actor };
}

export function stateChanged(): never {
  throw createError({
    statusCode: 409,
    message: 'Bounty changed in the meantime, please reload',
  });
}

/**
 * Give every contribution back (cancel, or staff deleting a bounty that was
 * never paid out). Run inside the transaction that closes the bounty.
 */
export async function refundContributions(tx: Tx, bounty: { id: string; title: string }) {
  const contributions = await tx
    .select({ userId: schema.bountyContributions.userId, amount: schema.bountyContributions.amount })
    .from(schema.bountyContributions)
    .where(eq(schema.bountyContributions.bountyId, bounty.id))
    // Same account lock order as donations, so the two cannot deadlock
    .orderBy(schema.bountyContributions.userId);

  for (const c of contributions) {
    await changeBonusPoints(tx, {
      userId: c.userId,
      amount: c.amount,
      type: 'bounty_refund',
      description: bounty.title,
      refId: bounty.id,
    });
  }
}
