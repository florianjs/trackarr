import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { shopItemSchema } from '../../../utils/shopSchemas';

const prices = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  price: shopItemSchema.shape.price,
});

export default defineEventHandler(async event => {
  const { user } = await requireAdminSession(event);
  const { ids, price } = await validateBody(event, prices);
  const { shopItems } = schema;
  const updated = await db.transaction(async tx => {
    const rows = await tx.update(shopItems).set({ price })
      .where(inArray(shopItems.id, ids)).returning({ id: shopItems.id });
    if (rows.length !== new Set(ids).size) throw createError({ statusCode: 409 });
    return rows.length;
  });
  await logAdminAction(event, user, {
    action:'shop.prices.update', targetType:'shop_item',
    summary:'Updated prices for ' + updated + ' shop items', metadata:{ ids, price },
  });
  return { updated };
});
