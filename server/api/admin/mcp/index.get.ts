import { requireAdminSession } from '../../../utils/adminAuth';
import { mcpSettingsRevision, readMcpSettings } from '../../../utils/mcpSettings';
import { mcpClientNames, mcpConfig } from '../../../mcp/config';

/** GET /api/admin/mcp */
export default defineEventHandler(async event => {
  await requireAdminSession(event);
  const settings = await readMcpSettings();
  return {
    settings, revision: mcpSettingsRevision(settings), configured: !!mcpConfig,
    endpoint: settings.mcpEnabled ? mcpConfig?.resource ?? null : null,
    restEndpoint: mcpConfig?.restResource ?? null, clients: mcpClientNames(),
  };
});
