import { asc } from 'drizzle-orm';
import { db } from '../../../db';
import { quests } from '../../../db/schema';
import { requireAdminSession } from '../../../utils/adminAuth';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  return db.select().from(quests).orderBy(asc(quests.cadence), asc(quests.sortOrder), asc(quests.createdAt));
});
