import { db, schema } from '../../db';
import { asc } from 'drizzle-orm';
import { categoryTree } from '../../../shared/utils/categoryTree';

export default defineEventHandler(async event => {
  await requireAuthSession(event);
  return categoryTree(await db.select().from(schema.categories).orderBy(asc(schema.categories.name)));
});
