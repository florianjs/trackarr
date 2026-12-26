import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { readPluginUpload } from '../../../utils/launchMedia';
import { saveSitePlugin } from '../../../utils/sitePlugins';
import { pluginChange } from '../../../../shared/utils/sitePlugins';

export default defineEventHandler(async event => {
  const { user } = await requireAdminSession(event);
  const multipart = getHeader(event, 'content-type')?.toLowerCase().startsWith('multipart/form-data');
  const media = multipart ? await readPluginUpload(event) : undefined;
  const change = media?.change ?? await validateBody(event, pluginChange);
  const state = await saveSitePlugin(change, media?.upload);
  await logAdminAction(event, user, {
    action: 'plugins.' + change.action, targetType: 'plugin', targetId: state.config.id,
    summary: 'Updated site plugin ' + state.config.id,
    metadata: { enabled: state.enabled, revision: state.revision },
  });
  return state;
});
