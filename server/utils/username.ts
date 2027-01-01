import { and, ne, sql } from 'drizzle-orm';
import { users } from '../db/schema';
import type { Tx } from './bonus';
import { REGISTRATION_LOCK } from './sitePlugins';

/** Keep the case-insensitive check and the write serialized with sign-ups and other renames. */
export async function requireAvailableUsername(tx: Tx, userId: string, username: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(${REGISTRATION_LOCK})`);
  const [taken] = await tx.select({ id: users.id }).from(users)
    .where(and(sql`lower(${users.username}) = lower(${username})`, ne(users.id, userId)))
    .limit(1);
  if (taken) throw createError({ statusCode: 409, message: 'Username already taken' });
}
