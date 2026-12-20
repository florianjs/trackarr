import { rateLimit, RATE_LIMITS } from '../utils/rateLimit';
import { db, schema } from '../db';
import { catalogPresetsSchema, validateBody } from '../utils/schemas';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const filters = await validateBody(event, catalogPresetsSchema);
  const prefs = schema.memberPreferences;
  await db.insert(prefs).values({ userId: user.id, filters })
    .onConflictDoUpdate({ target: prefs.userId, set: { filters } });
  return filters;
});
