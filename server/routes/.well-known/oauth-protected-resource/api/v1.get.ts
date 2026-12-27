import { REST_API_DOCS } from '../../../../../shared/utils/integrationDocs';
import { limitMcpEntry, requireRestAvailable } from '../../../../mcp/access';

export default defineEventHandler(async event => {
  await limitMcpEntry(event, 'oauth');
  const { config, settings } = await requireRestAvailable(event);
  return {
    resource: config.restResource,
    resource_name: 'Trackarr REST API',
    resource_documentation: REST_API_DOCS,
    authorization_servers: [config.issuer],
    bearer_methods_supported: ['header'],
    scopes_supported: settings.scopes,
  };
});
