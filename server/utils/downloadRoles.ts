import { inArray } from 'drizzle-orm';
import { db } from '../db';
import { roles } from '../db/schema';

export const MAX_DOWNLOAD_ROLES = 50;

/** Deduplicate and reject ids of roles that do not exist. */
export async function validateDownloadRoleIds(ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length > MAX_DOWNLOAD_ROLES) {
    throw createError({ statusCode: 400, message: 'Too many download roles' });
  }
  if (!unique.length) return unique;
  const found = await db.select({ id: roles.id }).from(roles).where(inArray(roles.id, unique));
  if (found.length !== unique.length) {
    throw createError({ statusCode: 400, message: 'Invalid download roles' });
  }
  return unique;
}
