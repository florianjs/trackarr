import { and, desc, eq, gt } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { mayUseMcp } from '../../../mcp/access';
import { mcpConfig } from '../../../mcp/config';
import { requireAuthSession, type AuthUserState } from '../../../utils/adminAuth';
import { readMcpSettings } from '../../../utils/mcpSettings';
import { isMcpAccountBlocked } from '../../../utils/mcpActivity';

export default defineEventHandler(async event => {
  const session = await requireAuthSession(event);
  const { mcpConnections: table } = schema;
  const settings = await readMcpSettings();
  const apiAvailable = !!mcpConfig && settings.scopes.length > 0 &&
    await mayUseMcp(event, event.context.authUser as AuthUserState, settings) && !await isMcpAccountBlocked(session.user.id);
  const available = apiAvailable && settings.mcpEnabled;
  const rows = await db.select({
    id: table.id, clientId: table.clientId, surface: table.surface, scopes: table.scopes,
    createdAt: table.createdAt, lastUsedAt: table.lastUsedAt,
  }).from(table).where(and(eq(table.userId, session.user.id),
    eq(table.sessionVersion, session.sessionVersion ?? 0), gt(table.expiresAt, new Date())))
    .orderBy(desc(table.createdAt)).limit(10);
  return {
    available,
    restUrl: apiAvailable ? mcpConfig?.restResource ?? null : null,
    url: available ? mcpConfig?.resource ?? null : null,
    connections: rows.map(({ clientId, ...row }) => ({
      ...row, clientName: mcpConfig?.clients.find(client => client.id === clientId)?.name ?? clientId,
    })),
  };
});
