import { and, desc, eq, like } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { actionPrefixPattern } from '../../../utils/adminLog';
import { uuidSchema } from '../../../utils/schemas';

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  // Prefix of an action code: "user" lists user.ban, user.role…
  action: z.string().trim().max(80).optional(),
  actor: uuidSchema.optional(),
});

/**
 * GET /api/admin/security/audit?limit=50&offset=0&action=user&actor=<id>
 * Staff actions, most recent first (admin only). While panic mode is on,
 * summaries recorded before it are ciphertext.
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  const query = await getValidatedQuery(event, querySchema.parse);

  const conditions = [];
  if (query.action) {
    const pattern = actionPrefixPattern(query.action);
    if (!pattern) {
      throw createError({ statusCode: 400, message: 'Invalid action filter' });
    }
    conditions.push(like(schema.adminActions.action, pattern));
  }
  if (query.actor) {
    conditions.push(eq(schema.adminActions.actorId, query.actor));
  }

  // One more than asked: tells whether another page exists without a count
  const rows = await db
    .select({
      id: schema.adminActions.id,
      createdAt: schema.adminActions.createdAt,
      actorId: schema.adminActions.actorId,
      actorName: schema.users.username,
      actorRole: schema.adminActions.actorRole,
      action: schema.adminActions.action,
      targetType: schema.adminActions.targetType,
      targetId: schema.adminActions.targetId,
      summary: schema.adminActions.summary,
      metadata: schema.adminActions.metadata,
    })
    .from(schema.adminActions)
    .leftJoin(schema.users, eq(schema.users.id, schema.adminActions.actorId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(schema.adminActions.createdAt), desc(schema.adminActions.id))
    .limit(query.limit + 1)
    .offset(query.offset);

  return {
    entries: rows.slice(0, query.limit),
    hasMore: rows.length > query.limit,
  };
});
