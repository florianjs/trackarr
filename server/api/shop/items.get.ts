import { asc, eq } from 'drizzle-orm';
import { db, schema } from '../../db';
import { requireBonusEnabled, shopPrice } from '../../utils/bonus';

/**
 * GET /api/shop/items
 * Items currently on sale
 */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  await requireBonusEnabled();

  const items = await db
    .select({
      id: schema.shopItems.id,
      name: schema.shopItems.name,
      description: schema.shopItems.description,
      type: schema.shopItems.type,
      price: schema.shopItems.price,
      value: schema.shopItems.value,
    })
    .from(schema.shopItems)
    .where(eq(schema.shopItems.isActive, true))
    .orderBy(asc(schema.shopItems.sortOrder), asc(schema.shopItems.price));
  return items.map(item => ({ ...item, price: shopPrice(item, user.isAdmin) }));
});
