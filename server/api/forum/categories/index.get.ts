import { db } from '~~/server/db';
import { forumCategories, forumTopics } from '~~/server/db/schema';
import { asc, count } from 'drizzle-orm';

const categoriesQuery = db.query.forumCategories.findMany({
  orderBy: [asc(forumCategories.order)],
  with: {
    topics: {
      limit: 1,
      orderBy: (topics, { desc }) => [desc(topics.updatedAt)],
    },
  },
}).prepare('forum_categories');

export default defineEventHandler(async (event) => {
  await requireAuthSession(event);

  const categories = await categoriesQuery.execute();

  const totals = await db.select({ category: forumTopics.categoryId, total: count() })
    .from(forumTopics).groupBy(forumTopics.categoryId);
  const counts = new Map(totals.map(row => [row.category, row.total]));
  return categories.map(category => ({ ...category, topicCount: counts.get(category.id) ?? 0 }));
});
