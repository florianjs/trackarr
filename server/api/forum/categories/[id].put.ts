import { db } from '~~/server/db';
import { forumCategories } from '~~/server/db/schema';
import { requireAdminSession } from '~~/server/utils/adminAuth';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

const updateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().max(500).nullable().optional(),
  order: z.number().int().min(0).max(10_000).optional(),
}).strict().refine(body => body.name !== undefined || body.description !== undefined || body.order !== undefined, {
  message: 'Nothing to change',
});

export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  
  const id = getRouterParam(event, 'id');
  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Category ID is required',
    });
  }

  const body = updateSchema.parse(await readBody(event));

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
    .set({
      name: body.name ?? existing.name,
      ...(body.description !== undefined && { description: body.description }),
      order: body.order ?? existing.order,
    })
    .where(eq(forumCategories.id, id))
    .returning();

  return updated[0];
});
