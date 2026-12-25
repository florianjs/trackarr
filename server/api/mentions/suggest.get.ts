import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../../db';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';

const querySchema = z.object({ q: z.string().regex(/^[a-zA-Z0-9_-]{2,20}$/) });

/**
 * GET /api/mentions/suggest?q=
 * Names that start with what the member is typing after "@"
 */
export default defineEventHandler(async (event): Promise<string[]> => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, { ...RATE_LIMITS.search, prefix: 'mention' });
  const { q } = await getValidatedQuery(event, querySchema.parse);
  const { users } = schema;
  // "_" is a letter here, not a wildcard
  const pattern = q.toLowerCase().replaceAll('_', '\\_') + '%';
  const rows = await db.select({ username: users.username }).from(users)
    .where(and(sql`lower(${users.username}) like ${pattern}`, eq(users.isBanned, false), ne(users.id, user.id)))
    .orderBy(asc(sql`length(${users.username})`), asc(users.username))
    .limit(8);
  return rows.map((row) => row.username);
});
