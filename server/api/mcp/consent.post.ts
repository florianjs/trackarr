import { mcpConsentSchema, saveMcpConsent } from '../../mcp/consent';
import { limitMcpEntry } from '../../mcp/access';
import { validateBody } from '../../utils/schemas';

export default defineEventHandler(async event => {
  await limitMcpEntry(event, 'oauth');
  return saveMcpConsent(event, await validateBody(event, mcpConsentSchema));
});
