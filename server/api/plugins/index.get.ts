import { memberPluginBlocks } from '../../utils/sitePlugins';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  return memberPluginBlocks(user.id);
});
