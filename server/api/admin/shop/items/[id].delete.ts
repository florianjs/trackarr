import { eq } from 'drizzle-orm';
import { db, schema } from '../../../../db';
import { requireAdminSession } from '../../../../utils/adminAuth';
import { logAdminAction } from '../../../../utils/adminLog';
import { uuidSchema, validateParam } from '../../../../utils/schemas';

/**
 * DELETE /api/admin/shop/items/:id
 * Past purchases stay in the ledger (by name), so deleting is safe
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const id = validateParam(event, 'id', uuidSchema);

  const deleted = await db
    .delete(schema.shopItems)
    .where(eq(schema.shopItems.id, id))
    .returning({ id: schema.shopItems.id, name: schema.shopItems.name });
  if (deleted.length === 0) throw createError({ statusCode: 404, message: 'Item not found' });

  await logAdminAction(event, session.user, {
    action: 'shop.item.delete',
    targetType: 'shop_item',
    targetId: id,
    summary: `Deleted the shop item "${deleted[0]!.name}"`,
  });

  return { success: true };
});
