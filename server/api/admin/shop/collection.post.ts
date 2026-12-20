import { randomUUID } from 'node:crypto';
import { inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { cosmeticTypes, variants } from '../../../../shared/utils/cosmetics';

const collection = z.object({
  type: z.enum([...cosmeticTypes, 'all'] as const), price: z.number().int().min(1).max(10_000_000),
  isActive: z.boolean(), sortOrder: z.number().int().min(0).max(10000),
});
export default defineEventHandler(async event => {
  const { user } = await requireAdminSession(event);
  const input = await validateBody(event, collection);
  const added = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(7202615)`);
    const types = input.type === 'all' ? cosmeticTypes : [input.type];
    const { shopItems } = schema;
    const listed = await tx.select({ type:shopItems.type, value:shopItems.value }).from(shopItems)
      .where(inArray(shopItems.type, [...types]));
    const missing = types.flatMap(type => variants[type]
      .map((name, i) => ({...input, type, id: randomUUID(), name, value:i+1}))
      .filter(item => !listed.some(row => row.type === type && row.value === item.value)));
    if (missing.length) await tx.insert(schema.shopItems).values(missing);
    return missing.length;
  });
  await logAdminAction(event, user, {
    action:'shop.collection.create', targetType:'shop_item',
    summary:'Created ' + added + ' shop items', metadata:{ ...input, added },
  });
  return { added };
});
