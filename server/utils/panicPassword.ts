import { asc, isNotNull } from 'drizzle-orm';
import { db } from '../db';
import { users } from '../db/schema';

/**
 * Check a typed panic password against the hash set at setup.
 * `null`: no panic password was ever configured.
 *
 * The hash is looked up by itself, not by "oldest admin": demoting the account
 * that holds it must not disable panic mode.
 */
export async function checkPanicPassword(panicPassword: string): Promise<boolean | null> {
  const admin = await db.query.users.findFirst({
    where: isNotNull(users.panicPasswordHash),
    orderBy: asc(users.createdAt),
  });
  if (!admin?.panicPasswordHash) return null;
  return verifyPassword(admin.panicPasswordHash, panicPassword);
}
