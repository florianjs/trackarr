import { db, schema } from '../../db';
import { asc } from 'drizzle-orm';
import { categoryTree } from '../../../shared/utils/categoryTree';

const categoriesQuery = db.select().from(schema.categories)
  .orderBy(asc(schema.categories.name)).prepare('category_list');

export default defineEventHandler(async event => {
  await requireAuthSession(event);
  return categoryTree(await categoriesQuery.execute());
});
