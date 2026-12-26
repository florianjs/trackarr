import { requireAdminSession } from '../../../utils/adminAuth';
import { validateQuery } from '../../../utils/schemas';
import { listSitePlugins } from '../../../utils/sitePlugins';
import { pluginPreviewQuery, previewPluginBlocks } from '../../../../shared/utils/sitePlugins';

// The audience selects a presentation. It never replaces the authenticated
// principal or grants access to a member action.
export default defineEventHandler(async event => {
  await requireAdminSession(event);
  const { audience } = validateQuery(event, pluginPreviewQuery);
  setHeader(event, 'Cache-Control', 'private, no-store');
  return previewPluginBlocks(await listSitePlugins(), audience, Date.now());
});
