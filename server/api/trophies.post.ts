import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { trophies, memberTrophies } from '../db/schema';
import { changeBonusPoints, rethrowBonusError } from '../utils/bonus';
import { rateLimit, RATE_LIMITS } from '../utils/rateLimit';
import { validateBody } from '../utils/schemas';
import { requireTrophies, trophyProgress } from '../utils/trophies';
import { getBonusSettings } from '../utils/settings';
import { progressFor } from '../../shared/utils/trophies';

const claim = z.object({ id: z.string().max(64), price: z.number().int().nonnegative() });

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const { id, price } = await validateBody(event, claim);
  try {
    return await db.transaction(async tx => {
      await requireTrophies(tx);
      const [item] = await tx.select().from(trophies)
        .where(and(eq(trophies.id, id), eq(trophies.deleted, false), eq(trophies.enabled, true))).for('share');
      if (!item || item.secret) throw createError({ statusCode: 404 });
      if (price !== (item.metric === 'price' ? item.target : 0)) throw createError({ statusCode: 409 });
      if (price) {
        if (!(await getBonusSettings(tx)).enabled) throw createError({ statusCode: 403 });
      } else if (!progressFor(item, await trophyProgress(tx, user.id)).ready) {
        throw createError({ statusCode: 403 });
      }
      // Unique ownership and debit share the transaction, including concurrent clicks.
      const [acquired] = await tx.insert(memberTrophies).values({ userId: user.id, trophyId: id })
        .onConflictDoNothing().returning();
      if (acquired && price) await changeBonusPoints(tx, {
        userId: user.id, amount: -price, type: 'purchase', refId: id, description: item.name,
      });
      return { success: true, acquired: !!acquired };
    });
  } catch (error) {
    rethrowBonusError(error);
  }
});
