import { limitMcpEntry, requireMcpAvailable } from '../../../../mcp/access';
import { oauthMetadata } from '../../../../mcp/config';

export default defineEventHandler(async event => {
  await limitMcpEntry(event, 'oauth');
  await requireMcpAvailable(event);
  return oauthMetadata();
});
