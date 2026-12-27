import { requireAdminSession } from '../../../utils/adminAuth';
import { mcpSettingsRevision, readMcpSettings } from '../../../utils/mcpSettings';
import { mcpConfig } from '../../../mcp/config';

/** GET /api/admin/mcp */
export default defineEventHandler(async event => {
  await requireAdminSession(event);
  const settings = await readMcpSettings();
  return {
    settings, revision: mcpSettingsRevision(settings), configured: !!mcpConfig,
    endpoint: mcpConfig?.resource ?? null, restEndpoint: mcpConfig?.restResource ?? null,
  };
});
