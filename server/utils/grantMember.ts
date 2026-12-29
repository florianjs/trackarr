import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { parseGrantTarget } from './grantTarget';

/** ID of the member an admin typed: username (whatever the case) or user ID */
export async function findGrantMember(user: string): Promise<string> {
  const target = parseGrantTarget(user);
  if (!target) {
    throw createError({ statusCode: 400, message: 'Enter a username or a user ID' });
  }
  const [member] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(
      target.by === 'id'
        ? eq(schema.users.id, target.id)
        : sql`lower(${schema.users.username}) = lower(${target.username})`
    )
    .limit(1);
  if (!member) {
    throw createError({ statusCode: 404, message: `No member found for "${user}"` });
  }
  return member.id;
}
