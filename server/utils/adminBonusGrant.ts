import type { H3Event } from 'h3';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '~~/server/db';
import { logAdminAction, type AdminActor } from '~~/server/utils/adminLog';
import { changeBonusPoints, rethrowBonusError } from '~~/server/utils/bonus';

export const grantAmountSchema = z.number().int().min(-10_000_000).max(10_000_000).refine((n) => n !== 0);
export const grantReasonSchema = z.string().trim().min(1).max(200);

/**
 * Grant (positive) or remove (negative) points on behalf of an admin: moves
 * the balance, writes the ledger line and the admin log.
 */
export async function applyAdminGrant(
  event: H3Event,
  admin: AdminActor & { username: string },
  userId: string,
  amount: number,
  reason: string
): Promise<{ success: true; points: number; username: string | null }> {
  try {
    await db.transaction((tx) =>
      changeBonusPoints(tx, {
        userId,
        amount,
        type: 'admin',
        description: `${reason} (by ${admin.username})`,
      })
    );
  } catch (err) {
    rethrowBonusError(err);
  }

  const [user] = await db
    .select({ points: schema.users.bonusPoints, username: schema.users.username })
    .from(schema.users)
    .where(eq(schema.users.id, userId));

  await logAdminAction(event, admin, {
    action: 'user.bonus',
    targetType: 'user',
    targetId: userId,
    summary:
      amount > 0
        ? `Granted ${amount} bonus points to ${user?.username ?? 'a member'}`
        : `Removed ${-amount} bonus points from ${user?.username ?? 'a member'}`,
    metadata: { amount, reason },
  });

  return { success: true, points: user?.points ?? 0, username: user?.username ?? null };
}
