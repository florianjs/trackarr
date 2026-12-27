import { limitMcpEntry, requireRestAvailable } from '../../../../mcp/access';
import { oauthMetadata } from '../../../../mcp/config';

export default defineEventHandler(async event => {
  await limitMcpEntry(event, 'oauth');
  await requireRestAvailable(event);
  return oauthMetadata();
});
