/**
 * GET /api/admin/torznab/logs
 * Get Torznab API request logs with pagination (admin only)
 */

import { eq } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import {
  getTorznabRecentLogs,
  getTorznabLogsByUser,
} from '../../../utils/torznabStats';

export default defineEventHandler(async (event) => {
  await requireAdminSession(event);

  const query = getQuery(event);
  const limit = Math.max(1, Math.min(parseInt(query.limit as string) || 50, 100));
  const offset = Math.max(0, parseInt(query.offset as string) || 0);

  if (query.userId !== undefined) {
    if (typeof query.userId !== 'string' || !query.userId) {
      throw createError({ statusCode: 400, message: 'Invalid user ID' });
    }
    const [user] = await db.select({ passkey: schema.users.passkey }).from(schema.users)
      .where(eq(schema.users.id, query.userId)).limit(1);
    if (!user) throw createError({ statusCode: 404, message: 'User not found' });
    return { ...await getTorznabLogsByUser(user.passkey, limit, offset), limit, offset };
  }
  if (query.passkey !== undefined) {
    throw createError({ statusCode: 400, message: 'Filter by user ID instead' });
  }
  return { ...await getTorznabRecentLogs(limit, offset), limit, offset };
});
