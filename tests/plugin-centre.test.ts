import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({
  authorize: vi.fn(),
  channel: '',
  token: '',
  credential: '',
  posters: false,
  banners: false,
  paused: false,
  demo: false,
}));
vi.mock('../server/utils/adminAuth', () => ({ requireAdminSession: settings.authorize }));
vi.mock('../server/utils/sitePlugins', () => ({ listSitePlugins: async () => [] }));
vi.mock('../server/utils/demo', () => ({ isDemoMode: () => settings.demo }));
vi.mock('../server/utils/integratedPlugins', () => ({
  getIntegratedPluginSettings: async () => ({ watchlistEnabled: true, mode: 'off', trophiesEnabled: true, shoutboxEnabled: true }),
}));
vi.mock('../server/utils/telegram', () => ({
  telegramSnapshot: async () => ({ config: { enabled: false, channel: settings.channel }, version: 'v1' }),
  telegramToken: () => settings.token,
}));
vi.mock('../server/utils/settings', () => ({
  SETTINGS_KEYS: { ARTWORK_ENRICHMENT_PAUSED: 'pause' },
  getArtworkEnrichmentSettings: async () => ({ posters: settings.posters, banners: settings.banners }),
  getSettingFresh: async () => String(settings.paused),
}));
vi.mock('../server/utils/artworkProviderKey', () => ({ tmdbCredential: async () => ({ value: settings.credential }) }));

async function centre() {
  const handler = (await import('../server/api/admin/plugins/index.get')).default;
  const rows = await handler({} as Parameters<typeof handler>[0]);
  return Object.fromEntries(rows.map(row => [row.config.id, row]));
}

describe('plugin centre', () => {
  beforeEach(() => {
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
    vi.stubGlobal('setHeader', vi.fn());
    Object.assign(settings, { channel: '', token: '', credential: '', posters: false, banners: false, paused: false, demo: false });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('requires an administrator', async () => {
    settings.authorize.mockRejectedValueOnce(new Error('Forbidden'));
    await expect(centre()).rejects.toThrow('Forbidden');
  });

  it('reports setup steps and keeps provider credentials and destinations off the list', async () => {
    expect(await centre()).toMatchObject({
      watchlist: { enabled: true, available: true },
      telegram: { enabled: false, available: false, reason: 'token' },
      artwork: { enabled: false, available: false, reason: 'key' },
    });
    settings.token = 'bot-secret';
    settings.credential = 'artwork-secret';
    expect(await centre()).toMatchObject({ telegram: { reason: 'channel' }, artwork: { reason: 'formats' } });
    settings.channel = '@private_channel';
    settings.banners = true;
    const result = await centre();
    expect(result).toMatchObject({
      telegram: { available: true, version: 'v1' },
      artwork: { enabled: true, available: true, artwork: { posters: false, banners: true } },
    });
    expect(JSON.stringify(result)).not.toMatch(/secret|private_channel/);
    settings.demo = true;
    settings.paused = true;
    expect(await centre()).toMatchObject({
      telegram: { available: false, reason: 'demo' },
      artwork: { enabled: false, available: true, artworkPaused: true, artwork: { banners: true } },
    });
  });
});
