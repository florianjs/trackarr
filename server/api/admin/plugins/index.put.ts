import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { saveSitePlugin } from '../../../utils/sitePlugins';
import { pluginChange } from '../../../../shared/utils/sitePlugins';

export default defineEventHandler(async event => {
  const { user } = await requireAdminSession(event);
  const change = await validateBody(event, pluginChange);
  const state = await saveSitePlugin(change);
  await logAdminAction(event, user, {
    action: 'plugins.' + change.action, targetType: 'plugin', targetId: state.config.id,
    summary: 'Updated site plugin ' + state.config.id,
    metadata: { enabled: state.enabled, revision: state.revision },
  });
  return state;
});
