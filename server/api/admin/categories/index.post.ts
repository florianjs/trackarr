import { db, schema } from '../../../db';
import { randomUUID } from 'crypto';
import { eq } from 'drizzle-orm';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody, adminCategorySchema } from '../../../utils/schemas';
import { isUniqueViolation } from '../../../utils/dbErrors';
import { categorySlug } from '../../../../shared/utils/categorySlug';

export default defineEventHandler(async (event) => {
  // Rate limit admin endpoints
  await rateLimit(event, RATE_LIMITS.admin);

  // Require admin authentication
  const session = await requireAdminSession(event);

  // Validate request body with Zod
  const body = await validateBody(event, adminCategorySchema);

  const name = body.name.trim();
  const parentId = body.parentId || null;

  // Generate slug, prefixing with parent slug if subcategory. The id is part
  // of it when the name has no Latin letters (shared/utils/categorySlug.ts).
  const id = randomUUID();
  let slug = body.slug || categorySlug(name, id);

  // If this is a subcategory, validate parent exists
  if (parentId) {
    const parent = await db.query.categories.findFirst({
      where: eq(schema.categories.id, parentId),
    });

    if (!parent) {
      throw createError({
        statusCode: 404,
        message: 'Parent category not found',
      });
    }

    // Prefix slug with parent slug for unique identification
    slug = `${parent.slug.length > 180 ? parent.id : parent.slug}-${slug}`;
  }

  try {
    const [category] = await db
      .insert(schema.categories)
      .values({
        id,
        name,
        slug,
        parentId,
        newznabId: body.newznabId ?? null,
        createdAt: new Date(),
      })
      .returning();

    await logAdminAction(event, session.user, {
      action: 'category.create',
      targetType: 'category',
      targetId: id,
      summary: `Created the ${parentId ? 'subcategory' : 'category'} "${name}"`,
      metadata: { slug, parentId },
    });

    return category;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw createError({
        statusCode: 409,
        message: 'Category already exists',
      });
    }
    throw error;
  }
});
