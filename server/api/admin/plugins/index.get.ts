import { requireAdminSession } from '../../../utils/adminAuth';
import { listSitePlugins } from '../../../utils/sitePlugins';
import { isDemoMode } from '../../../utils/demo';
import { getIntegratedPluginSettings } from '../../../utils/integratedPlugins';
import { telegramSnapshot, telegramToken } from '../../../utils/telegram';
import { telegramSetupReason } from '../../../../shared/utils/telegram';
import { getArtworkEnrichmentSettings, getSettingFresh, SETTINGS_KEYS } from '../../../utils/settings';
import { tmdbCredential } from '../../../utils/artworkProviderKey';
import type { IntegratedPluginState } from '../../../../shared/utils/sitePlugins';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  const [stored, flags, telegram, { posters, banners }, pause, credential] = await Promise.all([
    listSitePlugins(), getIntegratedPluginSettings(), telegramSnapshot(), getArtworkEnrichmentSettings(),
    getSettingFresh(SETTINGS_KEYS.ARTWORK_ENRICHMENT_PAUSED), tmdbCredential(),
  ]);
  const telegramReason = telegramSetupReason(telegram.config.channel, !!telegramToken(), isDemoMode());
  const artworkReason = !credential.value ? 'key' : !posters && !banners ? 'formats' : undefined;
  const { mode, rewards, shoutboxEnabled, trophiesEnabled } = flags;
  const tools: IntegratedPluginState[] = [
    { config: { id: 'shoutbox' }, enabled: shoutboxEnabled, available: !isDemoMode() },
    {
      config: { id: 'quests' }, enabled: mode !== 'off', available: trophiesEnabled, mode, rewards,
    },
    { config: { id: 'watchlist' }, enabled: flags.watchlistEnabled, available: true },
    {
      config: { id: 'telegram' }, enabled: telegram.config.enabled, version: telegram.version,
      available: !telegramReason, reason: telegramReason,
    },
    {
      config: { id: 'artwork' }, enabled: (posters || banners) && pause !== 'true', artwork: { posters, banners },
      artworkPaused: pause === 'true',
      available: !artworkReason, reason: artworkReason,
    },
  ];
  return [...tools, ...stored];
});
