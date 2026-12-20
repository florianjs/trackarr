import { count, desc, ilike } from 'drizzle-orm';
import { db } from '~~/server/db';
import { forumTopics } from '~~/server/db/schema';
import { escapeLike } from '~~/server/utils/validation';
import { validateQuery } from '~~/server/utils/schemas';
import { forumPageSchema, paginationOf } from '~~/shared/utils/forum';
import { z } from 'zod';

const schema = forumPageSchema.extend({ search: z.string().trim().max(200).default('') });

export default defineEventHandler(async event => {
  await requireAuthSession(event);
  const { search, page, limit } = validateQuery(event, schema);
  const where = search ? ilike(forumTopics.title, `%${escapeLike(search)}%`) : undefined;
  const [topics, [total]] = await Promise.all([
    db.query.forumTopics.findMany({
      where,
      orderBy: [desc(forumTopics.updatedAt), desc(forumTopics.id)],
      limit, offset: (page - 1) * limit,
      with: {
        author: { columns: { id: true, username: true, avatarUrl: true } },
        category: { columns: { name: true } },
      },
    }),
    db.select({ value: count() }).from(forumTopics).where(where),
  ]);
  return { topics, pagination: paginationOf(page, limit, total?.value ?? 0) };
});
