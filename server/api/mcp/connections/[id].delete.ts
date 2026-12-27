import { and, eq } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { getMcpProvider } from '../../../mcp/provider';
import { mcpConfig, mcpRequestId } from '../../../mcp/config';
import { requireAuthSession } from '../../../utils/adminAuth';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  const id = mcpRequestId.safeParse(getRouterParam(event, 'id'));
  if (!id.success) throw createError({ statusCode: 404, message: 'MCP connection not found' });
  const { mcpConnections: table } = schema;
  const [removed] = await db.delete(table).where(and(eq(table.id, id.data), eq(table.userId, user.id)))
    .returning({ id: table.id });
  if (!removed) throw createError({ statusCode: 404, message: 'MCP connection not found' });
  // This deletion is authoritative even when OAuth has been disabled.
  if (mcpConfig) {
    const provider = getMcpProvider();
    await Promise.all([
      provider.Grant.adapter.destroy(id.data),
      provider.AccessToken.revokeByGrantId(id.data),
      provider.RefreshToken.revokeByGrantId(id.data),
      provider.AuthorizationCode.revokeByGrantId(id.data),
    ]).catch(error => console.warn('[MCP] OAuth cleanup deferred after connection revocation:', (error as Error).message));
  }
  return sendNoContent(event);
});
