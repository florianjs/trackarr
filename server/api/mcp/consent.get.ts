import { inspectMcpConsent } from '../../mcp/consent';
import { limitMcpEntry, requireRestAvailable } from '../../mcp/access';
import { MCP_CONSENT_PATH, mcpRequestId } from '../../mcp/config';

export default defineEventHandler(async event => {
  await limitMcpEntry(event, 'oauth');
  const { open, request } = getQuery(event);
  const id = mcpRequestId.safeParse(open ?? request);
  if (!id.success) throw createError({ statusCode: 400, message: 'Invalid MCP authorization request' });
  if (open !== undefined) {
    await requireRestAvailable(event);
    const session = await getUserSession(event);
    const destination = session.user
      ? MCP_CONSENT_PATH + '?request=' + id.data
      : '/auth/login?mcpRequest=' + id.data;
    return sendRedirect(event, destination, 303);
  }
  const { config, client, scopes, surface, review, session, interaction } = await inspectMcpConsent(event, id.data);
  setHeader(event, 'Cache-Control', 'no-store');
  return {
    clientName: client.name, siteHost: config.host, scopes, surface, review,
    account: session.user.username,
    // Checked by the provider against the redirect URIs of the client
    returnHost: new URL(String(interaction.params.redirect_uri)).host,
  };
});
