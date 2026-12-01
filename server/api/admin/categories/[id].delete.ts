import { db, schema } from '../../../db';
import { eq } from 'drizzle-orm';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';

export default defineEventHandler(async (event) => {
  // Require admin authentication
  const session = await requireAdminSession(event);

  const id = getRouterParam(event, 'id');

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Category ID is required',
    });
  }

  // Panic mode clears the category of every torrent and keeps it encrypted:
  // the check below would see none, and restoring a torrent into a deleted
  // category fails the whole restore (foreign key)
  const [panic] = await db.select().from(schema.panicState).limit(1);
  if (panic?.isEncrypted) {
    throw createError({
      statusCode: 503,
      message: 'Categories cannot be deleted while the site is locked',
    });
  }

  // Check if there are torrents in this category
  const torrentCount = await db.query.torrents.findFirst({
    where: (t, { eq }) => eq(t.categoryId, id),
  });

  if (torrentCount) {
    throw createError({
      statusCode: 400,
      message: 'Cannot delete category with torrents',
    });
  }

  // Check if this category has subcategories
  const subcategory = await db.query.categories.findFirst({
    where: eq(schema.categories.parentId, id),
  });

  if (subcategory) {
    throw createError({
      statusCode: 400,
      message:
        'Cannot delete category with subcategories. Delete subcategories first.',
    });
  }

  const [deleted] = await db
    .delete(schema.categories)
    .where(eq(schema.categories.id, id))
    .returning({ name: schema.categories.name });

  if (deleted) {
    await logAdminAction(event, session.user, {
      action: 'category.delete',
      targetType: 'category',
      targetId: id,
      summary: `Deleted the category "${deleted.name}"`,
    });
  }

  return { success: true };
});
