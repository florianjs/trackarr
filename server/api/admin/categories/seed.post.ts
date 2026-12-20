import { sql } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { missingCategories } from '../../../db/defaultCategories';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';

export default defineEventHandler(async (event) => {
  await rateLimit(event, RATE_LIMITS.admin);
  const session = await requireAdminSession(event);

  const created = await db.transaction(async tx => {
    await tx.execute(sql`lock table categories in share row exclusive mode`);
    const existing = await tx.select().from(schema.categories);
    const rows = missingCategories(existing);
    if (!rows.length) return 0;
    const inserted = await tx.insert(schema.categories).values(rows)
      .onConflictDoNothing().returning({ id: schema.categories.id });
    return inserted.length;
  });

  await logAdminAction(event, session.user, {
    action: 'category.seed',
    targetType: 'category',
    summary: `Created the ${created} default categories`,
    metadata: { created },
  });

  return { success: true, created };
});
