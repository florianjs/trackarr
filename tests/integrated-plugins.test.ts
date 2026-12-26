import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isPlugin, isStoredPlugin, pluginChange } from '../shared/utils/sitePlugins';
import { getBrandingPluginSettings, getIntegratedPluginSettings } from '../server/utils/integratedPlugins';
import { getQuestSettings, questSettingsInputSchema, saveQuestSettings } from '../server/utils/quests';
import { forgetSetting, SETTINGS_KEYS } from '../server/utils/settings';
import { defaultMilestoneLadder } from '../shared/utils/quests';

const values = vi.hoisted(() => new Map<string, string>());
vi.mock('../server/db', () => ({ db: {} }));
vi.mock('../server/tracker/client', () => ({ invalidateTracker: vi.fn() }));
vi.mock('../server/utils/bonus', () => ({ changeBonusPoints: vi.fn() }));
vi.mock('../server/utils/trophies', () => ({ requireTrophies: vi.fn(), trophiesEnabled: vi.fn() }));
vi.mock('../server/utils/settings', async importOriginal => ({
  ...await importOriginal<typeof import('../server/utils/settings')>(),
  getSettingsFresh: async () => new Map(values),
  getSettingFresh: async (key: string) => values.get(key) ?? null,
  setSetting: async (key: string, value: string, _tx: unknown, date: Date) => { values.set(key, value); stamps.set(key, date); },
}));

const { STREAKS_MODE, STREAKS_RESUME_MODE, SHOUTBOX_ENABLED, TROPHIES_ENABLED, BONUS_ENABLED } = SETTINGS_KEYS;
const stamps = new Map<string, Date>();
const tx = { execute: vi.fn(), select: () => ({ from: () => Object.assign([], { where: async () =>
  [...values].map(([key, value]) => ({ key, value, updatedAt: stamps.get(key) })) }) }) } as unknown as Parameters<typeof saveQuestSettings>[0];

describe('plugins with existing site settings', () => {
  beforeEach(() => {
    values.clear();
    stamps.clear();
    vi.stubEnv('TRACKARR_DEMO', 'false');
    vi.stubGlobal('createError', (input: object) => Object.assign(new Error(), input));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(['shoutbox', 'quests', 'watchlist', 'telegram', 'artwork'])('registers %s without allowing a second switch', id => {
    expect(isPlugin(id)).toBe(true);
    expect(isStoredPlugin(id)).toBe(false);
    expect(pluginChange.safeParse({ action: 'toggle', id, revision: 0, enabled: true }).success).toBe(false);
  });

  it('keeps defaults without writing them and respects demo restrictions', async () => {
    expect(await getIntegratedPluginSettings()).toMatchObject({ mode: 'full', rewards: 'full', shoutboxEnabled: true, watchlistEnabled: true });
    expect(values.size).toBe(0);
    values.set(SETTINGS_KEYS.WATCHLIST_ENABLED, 'false');
    expect((await getIntegratedPluginSettings()).watchlistEnabled).toBe(false);
    values.set(SHOUTBOX_ENABLED, 'false');
    expect((await getIntegratedPluginSettings()).shoutboxEnabled).toBe(false);
    values.set(SHOUTBOX_ENABLED, 'true');
    expect((await getIntegratedPluginSettings()).shoutboxEnabled).toBe(true);
    vi.stubEnv('TRACKARR_DEMO', 'true');
    expect((await getIntegratedPluginSettings()).shoutboxEnabled).toBe(false);
  });

  it.each(['full', 'trophies_only'] as const)('restores %s without changing rewards or thresholds', async mode => {
    values.set(STREAKS_MODE, mode);
    values.set(BONUS_ENABLED, 'false');
    values.set(SETTINGS_KEYS.STREAK_THRESHOLD_SECONDS, '900');
    expect((await getIntegratedPluginSettings()).rewards).toBe('trophies_only');
    await saveQuestSettings(tx, { enabled: false, expectedMode: mode });
    await saveQuestSettings(tx, { enabled: false, expectedMode: 'off' });
    expect(values.get(STREAKS_RESUME_MODE)).toBe(mode);
    expect((await getIntegratedPluginSettings()).rewards).toBeNull();
    const settings = await saveQuestSettings(tx, { enabled: true, expectedMode: 'off' });
    expect(settings).toMatchObject({ mode, thresholdSeconds: 900 });
    expect(values.has(SETTINGS_KEYS.STREAK_MILESTONE_LADDER)).toBe(false);
    values.set(TROPHIES_ENABLED, 'false');
    expect((await getIntegratedPluginSettings()).rewards).toBeNull();
  });

  it('remembers a pause from the original settings screen', async () => {
    values.set(STREAKS_MODE, 'trophies_only');
    await saveQuestSettings(tx, { previous: await getQuestSettings(), mode: 'off', autoClaim: true, thresholdSeconds: 1500, ladder: defaultMilestoneLadder() });
    expect(await saveQuestSettings(tx, { enabled: true, expectedMode: 'off' }))
      .toMatchObject({ mode: 'trophies_only', autoClaim: true, thresholdSeconds: 1500 });
  });

  it('shares public branding reads but refreshes after a local write', async () => {
    const first = getBrandingPluginSettings();
    expect(getBrandingPluginSettings()).toBe(first);
    await first;
    forgetSetting(SHOUTBOX_ENABLED);
    expect(getBrandingPluginSettings()).not.toBe(first);
  });

  it('requires an explicit choice after a legacy writer replaces the pause', async () => {
    await saveQuestSettings(tx, { enabled: false, expectedMode: 'full' });
    stamps.set(STREAKS_MODE, new Date(0));
    await expect(saveQuestSettings(tx, { enabled: true, expectedMode: 'off' })).rejects.toMatchObject({ statusCode: 409 });
    expect(values.get(STREAKS_MODE)).toBe('off');
  });

  it('does not overwrite a newer set of quest rules with a stale editor draft', async () => {
    const previous = await getQuestSettings();
    values.set(SETTINGS_KEYS.QUESTS_AUTO_CLAIM, 'true');
    await expect(saveQuestSettings(tx, { ...previous, previous, mode: 'off' })).rejects.toMatchObject({ statusCode: 409 });
    expect(values.has(STREAKS_RESUME_MODE)).toBe(false);
    expect((await getQuestSettings()).autoClaim).toBe(true);
  });

  it('resumes an old off setting only on explicit request and rejects a stale toggle', async () => {
    values.set(STREAKS_MODE, 'off');
    expect((await getIntegratedPluginSettings()).mode).toBe('off');
    await expect(saveQuestSettings(tx, { enabled: false, expectedMode: 'full' })).rejects.toMatchObject({ statusCode: 409 });
    expect((await saveQuestSettings(tx, { enabled: true, expectedMode: 'off' })).mode).toBe('full');
    expect(questSettingsInputSchema.safeParse({ enabled: true, expectedMode: 'off', ladder: [] }).success).toBe(false);
  });
});
