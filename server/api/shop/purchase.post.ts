import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../../db';
import {
  changeBonusPoints,
  requireBonusEnabled,
  resolvePurchase,
  shopPrice,
  rethrowBonusError,
} from '../../utils/bonus';
import { usernameSchema } from '../../../shared/utils/userModeration';
import { recordAdminAction } from '../../utils/adminLog';
import { delegatedMembers } from '../../utils/delegatedRequest';
import { requireAvailableUsername } from '../../utils/username';
import { changeFreeleechTokens } from '../../utils/freeleechTokens';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { validateBody } from '../../utils/schemas';

const purchaseSchema = z.object({
  itemId: z.uuid(),
  price: z.number().int().nonnegative().optional(),
  username: usernameSchema.optional(),
});

/**
 * POST /api/shop/purchase
 * Spend points on a shop item; debit and effect happen in one transaction
 */
export default defineEventHandler(async (event) => {
  const session = await requireAuthSession(event);
  const { user } = session;
  await requireBonusEnabled();
  await rateLimit(event, RATE_LIMITS.mutation);
  const { itemId, price, username } = await validateBody(event, purchaseSchema);

  try {
    await db.transaction(async (tx) => {
      const [item] = await tx.select().from(schema.shopItems).where(eq(schema.shopItems.id, itemId)).for('share');
      if (!item) throw createError({ statusCode: 404, message: 'Item not found' });
      const cost = shopPrice(item, user.isAdmin);
      if (price !== undefined && price !== cost) throw createError({ statusCode: 412 });
      if (item.type === 'username_change') {
        if (!username) throw createError({ statusCode: 400, message: 'New username required' });
        await requireAvailableUsername(tx, user.id, username);
      } else if (username !== undefined) {
        throw createError({ statusCode: 412, message: 'Shop item changed' });
      }
      // Lock the buyer row so the ownership check and debit are consistent
      const [buyer] = await tx
        .select({ username: schema.users.username, canUseGifAvatar: schema.users.canUseGifAvatar })
        .from(schema.users)
        .where(eq(schema.users.id, user.id))
        .for('update');

      if (!buyer) throw createError({ statusCode: 404, message: 'User not found' });
      if (username === buyer.username) {
        throw createError({ statusCode: 400, message: 'Choose a different username' });
      }
      const resolved = resolvePurchase(item, {
        canUseGifAvatar: buyer.canUseGifAvatar,
      });
      if (!resolved.ok) {
        throw createError({ statusCode: 400, message: resolved.reason });
      }

      await changeBonusPoints(tx, {
        userId: user.id,
        amount: -cost,
        type: 'purchase',
        description: item.name,
        refId: item.id,
      });

      const effect = resolved.effect;
      if (effect.kind === 'username_change') {
        await tx.update(schema.users).set({ username }).where(eq(schema.users.id, user.id));
        await recordAdminAction(tx, event, user, {
          action: 'user.rename', targetType: 'user', targetId: user.id,
          summary: `Renamed ${buyer.username} to ${username} in the shop`,
          metadata: { username: { from: buyer.username, to: username }, cost },
        });
      } else if (effect.kind === 'upload_credit') {
        await tx
          .update(schema.users)
          .set({ uploaded: sql`${schema.users.uploaded} + ${effect.bytes}` })
          .where(eq(schema.users.id, user.id));
      } else if (effect.kind === 'invite') {
        await tx
          .update(schema.users)
          .set({
            invitesRemaining: sql`${schema.users.invitesRemaining} + ${effect.count}`,
          })
          .where(eq(schema.users.id, user.id));
      } else if (effect.kind === 'freeleech_token') {
        await changeFreeleechTokens(tx, {
          userId: user.id, amount: effect.count, type: 'purchase', description: item.name, refId: item.id,
        });
      } else if (effect.kind === 'cosmetic') {
        // Wear the first purchase immediately. Never replace a chosen design.
        const inventory = schema.memberCosmetics;
        const [existing] = await tx.select({variant:inventory.variant}).from(inventory)
          .where(and(eq(inventory.userId,user.id),eq(inventory.type,effect.type))).limit(1);
        const [added] = await tx.insert(schema.memberCosmetics).values({
          userId: user.id, type: effect.type, variant: effect.variant, equipped: !existing,
        }).onConflictDoNothing().returning();
        // Roll back the debit too, even for two listings of the same variant.
        if (!added) throw createError({ statusCode: 409, message: 'Already owned' });
      } else {
        await tx
          .update(schema.users)
          .set({ canUseGifAvatar: true })
          .where(eq(schema.users.id, user.id));
      }
    });
  } catch (err) {
    rethrowBonusError(err);
  }

  if (username && !delegatedMembers.has(event)) {
    await setUserSession(event, { ...session, user: { ...user, username } });
  }

  const [account] = await db
    .select({ points: schema.users.bonusPoints })
    .from(schema.users)
    .where(eq(schema.users.id, user.id));

  return { success: true, points: account?.points ?? 0 };
});
