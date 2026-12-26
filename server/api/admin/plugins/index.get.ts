import { requireAdminSession } from '../../../utils/adminAuth';
import { listSitePlugins } from '../../../utils/sitePlugins';
import { isDemoMode } from '../../../utils/demo';
import { getIntegratedPluginSettings } from '../../../utils/integratedPlugins';
import type { IntegratedPluginState } from '../../../../shared/utils/sitePlugins';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  const [stored, flags] = await Promise.all([listSitePlugins(), getIntegratedPluginSettings()]);
  const { mode, rewards, shoutboxEnabled, trophiesEnabled } = flags;
  const tools: IntegratedPluginState[] = [
    { config: { id: 'shoutbox' }, enabled: shoutboxEnabled, available: !isDemoMode() },
    {
      config: { id: 'quests' }, enabled: mode !== 'off', available: trophiesEnabled, mode, rewards,
    },
  ];
  return [...tools, ...stored];
});
