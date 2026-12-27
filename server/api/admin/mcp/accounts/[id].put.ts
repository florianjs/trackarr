import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireAdminSession } from '../../../../utils/adminAuth';
import { logAdminAction } from '../../../../utils/adminLog';
import { db, schema } from '../../../../db';
import { checkPanic } from '../../../../utils/sitePlugins';
import { validateBody, validateParam } from '../../../../utils/schemas';

const bodySchema = z.object({ blocked: z.boolean() }).strict();

export default defineEventHandler(async event => {
  const { user: actor } = await requireAdminSession(event);
  const userId = validateParam(event, 'id', z.string().min(1).max(128));
  const { blocked } = await validateBody(event, bodySchema);
  const [member] = await db.select({ id: schema.users.id, username: schema.users.username })
    .from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  if (!member) throw createError({ statusCode: 404, message: 'User not found' });
  const changed = await db.transaction(async tx => {
    await checkPanic(tx);
    if (blocked) {
      const [row] = await tx.insert(schema.mcpBlockedAccounts).values({ userId, blockedBy: actor.id })
        .onConflictDoNothing().returning({ userId: schema.mcpBlockedAccounts.userId });
      return !!row;
    }
    const [row] = await tx.delete(schema.mcpBlockedAccounts).where(eq(schema.mcpBlockedAccounts.userId, userId))
      .returning({ userId: schema.mcpBlockedAccounts.userId });
    return !!row;
  });
  if (changed) await logAdminAction(event, actor, {
    action: blocked ? 'mcp.block' : 'mcp.unblock', targetType: 'user', targetId: userId,
    summary: `${blocked ? 'Blocked' : 'Unblocked'} MCP access for ${member.username}`,
  });
  return { blocked };
});
