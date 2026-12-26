import { effectiveRewardsMode, parseStreaksMode } from '../../shared/utils/quests';
import { localSettingsRevision, getSettingsFresh, SETTINGS_KEYS, shoutboxAllowed } from './settings';

// Read all dependencies together. Neither the admin centre nor the menu
// should show a combination of values taken from different settings saves.
export async function getIntegratedPluginSettings() {
  const { WATCHLIST_ENABLED, SHOUTBOX_ENABLED, STREAKS_MODE, TROPHIES_ENABLED, BONUS_ENABLED } = SETTINGS_KEYS;
  const values = await getSettingsFresh([WATCHLIST_ENABLED, SHOUTBOX_ENABLED, STREAKS_MODE, TROPHIES_ENABLED, BONUS_ENABLED]);
  const mode = parseStreaksMode(values.get(STREAKS_MODE));
  const trophiesEnabled = values.get(TROPHIES_ENABLED) !== 'false';
  return {
    mode,
    trophiesEnabled,
    watchlistEnabled: values.get(WATCHLIST_ENABLED) !== 'false',
    shoutboxEnabled: shoutboxAllowed(values.get(SHOUTBOX_ENABLED)),
    rewards: trophiesEnabled ? effectiveRewardsMode(mode, values.get(BONUS_ENABLED) !== 'false') : null,
  };
}

// Only public menu hints may lag a remote update. Access checks and admin
// screens keep reading current settings. Share one snapshot across requests.
let branding: { revision: number; until: number; pending: ReturnType<typeof getIntegratedPluginSettings> } | undefined;
export function getBrandingPluginSettings() {
  const revision = localSettingsRevision();
  if (branding && branding.revision === revision && Date.now() < branding.until) return branding.pending;
  const pending = getIntegratedPluginSettings().catch(error => {
    if (branding?.pending === pending) branding = undefined;
    throw error;
  });
  branding = { revision, until: Date.now() + 2000, pending };
  return pending;
}
