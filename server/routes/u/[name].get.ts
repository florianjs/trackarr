import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../../db';

/**
 * GET /u/:name
 * Where "@name" leads: the profile of that member. The text of a message only
 * holds a name, and the profile address holds an id.
 */
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);
  const name = getRouterParam(event, 'name') ?? '';
  const [member] = await db.select({ id: schema.users.id }).from(schema.users)
    .where(eq(sql`lower(${schema.users.username})`, name.toLowerCase())).limit(1);
  return sendRedirect(event, `/users/${member?.id ?? 'unknown'}`, 302);
});
