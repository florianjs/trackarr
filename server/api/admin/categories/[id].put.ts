import { db, schema } from '../../../db';
import { eq } from 'drizzle-orm';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { z } from 'zod';
import { validateBody } from '../../../utils/schemas';
import { isUniqueViolation } from '../../../utils/dbErrors';
import { categorySlug } from '../../../../shared/utils/categorySlug';

const updateCategorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  newznabId: z.coerce.number().int().min(1000).max(9999).nullable().optional(),
});

export default defineEventHandler(async (event) => {
  // Rate limit admin endpoints
  await rateLimit(event, RATE_LIMITS.admin);

  // Require admin authentication
  const session = await requireAdminSession(event);

  const id = getRouterParam(event, 'id');

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Category ID is required',
    });
  }

  // Validate request body
  const body = await validateBody(event, updateCategorySchema);
  const name = body.name.trim();

  // Check if category exists
  const existingCategory = await db.query.categories.findFirst({
    where: eq(schema.categories.id, id),
  });

  if (!existingCategory) {
    throw createError({
      statusCode: 404,
      message: 'Category not found',
    });
  }

  // The slug follows the name. Same name (only the Torznab ID changed): the
  // slug stays as it is, its RSS feed URL with it.
  let slug = existingCategory.slug;
  if (name !== existingCategory.name) {
    slug = categorySlug(name, id);

    // If this is a subcategory, prefix with parent slug
    if (existingCategory.parentId) {
      const parent = await db.query.categories.findFirst({
        where: eq(schema.categories.id, existingCategory.parentId),
      });

      if (parent) {
        slug = `${parent.slug.length > 180 ? parent.id : parent.slug}-${slug}`;
      }
    }
  }

  try {
    const updateData: {
      name: string;
      slug: string;
      newznabId?: number | null;
    } = {
      name,
      slug,
    };

    // Only update newznabId if explicitly provided
    if (body.newznabId !== undefined) {
      updateData.newznabId = body.newznabId;
    }

    const [category] = await db
      .update(schema.categories)
      .set(updateData)
      .where(eq(schema.categories.id, id))
      .returning();

    await logAdminAction(event, session.user, {
      action: 'category.update',
      targetType: 'category',
      targetId: id,
      summary:
        existingCategory.name === name
          ? `Updated the category "${name}"`
          : `Renamed the category "${existingCategory.name}" to "${name}"`,
      metadata: { slug, ...(body.newznabId !== undefined && { newznabId: body.newznabId }) },
    });

    return category;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw createError({
        statusCode: 409,
        message: 'Category with this name already exists',
      });
    }
    throw error;
  }
});
