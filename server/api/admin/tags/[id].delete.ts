import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { eq } from 'drizzle-orm';

export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  const id = getRouterParam(event, 'id');
  if (!id) {
    throw createError({ statusCode: 400, message: 'Tag ID required' });
  }

  const [deleted] = await db
    .delete(schema.tags)
    .where(eq(schema.tags.id, id))
    .returning({ name: schema.tags.name });

  if (deleted) {
    await logAdminAction(event, session.user, {
      action: 'tag.delete',
      targetType: 'tag',
      targetId: id,
      summary: `Deleted the tag "${deleted.name}"`,
    });
  }

  return { success: true };
});
