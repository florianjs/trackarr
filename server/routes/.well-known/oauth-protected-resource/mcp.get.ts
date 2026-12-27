import { isRestImportScope } from '../../../../shared/utils/mcp';
import { limitMcpEntry, requireMcpAvailable } from '../../../mcp/access';

export default defineEventHandler(async event => {
  await limitMcpEntry(event, 'oauth');
  const { config, settings } = await requireMcpAvailable(event);
  return {
    resource: config.resource,
    resource_name: 'Trackarr',
    authorization_servers: [config.issuer],
    bearer_methods_supported: ['header'],
    scopes_supported: settings.scopes.filter(scope => !isRestImportScope(scope)),
  };
});
