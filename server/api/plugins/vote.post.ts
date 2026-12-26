import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { validateBody } from '../../utils/schemas';
import { memberPluginBlocks } from '../../utils/sitePlugins';
import { pollVote } from '../../../shared/utils/sitePlugins';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.pollVote);
  return memberPluginBlocks(user.id, await validateBody(event, pollVote));
});
