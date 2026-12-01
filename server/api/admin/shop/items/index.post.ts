import { randomUUID } from 'crypto';
import { db, schema } from '../../../../db';
import { requireAdminSession } from '../../../../utils/adminAuth';
import { logAdminAction } from '../../../../utils/adminLog';
import { validateBody } from '../../../../utils/schemas';
import { checkItemValue, shopItemSchema } from '../../../../utils/shopSchemas';

/**
 * POST /api/admin/shop/items
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const body = await validateBody(event, shopItemSchema);
  checkItemValue(body);

  const [item] = await db
    .insert(schema.shopItems)
    .values({ id: randomUUID(), ...body, description: body.description ?? null })
    .returning();

  await logAdminAction(event, session.user, {
    action: 'shop.item.create',
    targetType: 'shop_item',
    targetId: item?.id ?? null,
    summary: `Created the shop item "${body.name}"`,
    metadata: { type: body.type, price: body.price, value: body.value, isActive: body.isActive },
  });

  return item;
});
