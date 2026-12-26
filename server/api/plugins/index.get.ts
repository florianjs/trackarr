import { memberPluginBlocks } from '../../utils/sitePlugins';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  return memberPluginBlocks(user.id);
});
