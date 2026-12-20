import { eq } from 'drizzle-orm';
import { db, schema } from '../db';
import { catalogPresetsSchema } from '../utils/schemas';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  const prefs = await db.query.memberPreferences.findFirst({
    where: eq(schema.memberPreferences.userId, user.id), columns: { filters: true },
  });
  return catalogPresetsSchema.parse(prefs?.filters ?? []);
});
