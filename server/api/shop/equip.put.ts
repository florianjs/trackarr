import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { cosmeticTypes } from '../../../shared/utils/cosmetics';
import { db } from '../../db';
import { users, memberCosmetics as inventory } from '../../db/schema';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { validateBody } from '../../utils/schemas';

const request = z.object({ type: z.enum(cosmeticTypes), variant: z.number().int().positive().nullable() });
export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const { type, variant } = await validateBody(event, request);
  await db.transaction(async tx => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('update');
    const slot = and(eq(inventory.userId, user.id), eq(inventory.type, type));
    await tx.update(inventory).set({ equipped: false }).where(and(slot, eq(inventory.equipped, true)));
    if (variant !== null) {
      const [owned] = await tx.update(inventory).set({ equipped: true })
        .where(and(slot, eq(inventory.variant, variant))).returning();
      if (!owned) throw createError({ statusCode: 403 });
    }
  });
  return { success: true };
});
