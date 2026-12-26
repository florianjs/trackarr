import { effectiveRewardsMode, parseStreaksMode } from '../../shared/utils/quests';
import { getSettingsFresh, SETTINGS_KEYS, shoutboxAllowed } from './settings';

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
