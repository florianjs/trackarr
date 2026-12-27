import { db } from '~~/server/db';
import { forumCategories } from '~~/server/db/schema';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { eq } from 'drizzle-orm';
import { forumCategoryUpdateValues } from '~~/shared/utils/mcpForum';

export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  
  const id = getRouterParam(event, 'id');
  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Category ID is required',
    });
  }

  // Existing browser-created categories may predate the current MCP tool
  // bounds. Keep their browser updates compatible while MCP validates its
  // own inputs before this handler is invoked.
  const body = await readBody(event) as {
    name?: string;
    description?: string | null;
    order?: number;
  };

  // Check if category exists
  const existing = await db.query.forumCategories.findFirst({
    where: eq(forumCategories.id, id),
  });

  if (!existing) {
    throw createError({
      statusCode: 404,
      message: 'Category not found',
    });
  }

  // Update category
  const updated = await db
    .update(forumCategories)
    .set(forumCategoryUpdateValues(existing, body))
    .where(eq(forumCategories.id, id))
    .returning();

  return updated[0];
});
