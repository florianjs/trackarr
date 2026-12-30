import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  writes: vi.fn(),
  body: undefined as unknown,
  audit: vi.fn(),
  setKey: vi.fn(() => 'encrypted-fixture'),
  credential: vi.fn(),
}));
vi.mock('../server/db', () => ({ db: {} }));
vi.mock('../server/tracker/client', () => ({ invalidateTracker: vi.fn() }));
vi.mock('../server/utils/adminAuth', () => ({ requireAdminSession: async () => ({ user: { id: 'admin' } }) }));
vi.mock('../server/utils/adminLog', () => ({ describeFields: () => 'Updated artwork', logAdminAction: mocks.audit }));
vi.mock('../server/utils/schemas', () => ({
  validateBody: (_event: unknown, schema: { parse: (value: unknown) => unknown }) =>
    schema.parse(mocks.body ?? { anilist: true, tvmaze: false, posters: true, banners: false, tmdbKey: 'fixture-key' }),
}));
vi.mock('../server/utils/settings', () => ({
  getArtworkEnrichmentSettings: async () => ({ posters: true, banners: false }),
  setSettings: mocks.writes,
  SETTINGS_KEYS: {
    ANILIST_POSTERS: 'anilist_posters',
    TVMAZE_POSTERS: 'tvmaze_posters',
    TVMAZE_CREDIT: 'tvmaze_credit',
    ARTWORK_ENRICHMENT_POSTERS: 'posters',
    ARTWORK_ENRICHMENT_BANNERS: 'banners',
    TMDB_ADMIN_CREDENTIAL: 'credential',
  },
}));
vi.mock('../server/utils/artworkProviderKey', () => ({
  encodeAdminTmdbCredential: mocks.setKey,
  tmdbCredential: mocks.credential,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  mocks.body = undefined;
  mocks.writes.mockReset();
  mocks.audit.mockReset();
  mocks.credential.mockReset();
});

describe('admin artwork settings', () => {
  it('starts with both providers off and reads changes independently without caching', async () => {
    const { getArtworkEnrichmentSettings, SETTINGS_KEYS } = await vi.importActual<typeof import('../server/utils/settings')>('../server/utils/settings');
    const rows: { key: string; value: string }[] = [];
    const tx = { select: () => ({ from: () => ({ where: () => rows }) }) };
    const read = () => getArtworkEnrichmentSettings(tx as never);
    await expect(read()).resolves.toMatchObject({ anilist: false, tvmaze: false });
    rows.push({ key: SETTINGS_KEYS.ANILIST_POSTERS, value: 'true' });
    await expect(read()).resolves.toMatchObject({ anilist: true, tvmaze: false, posters: false, banners: false });
    rows.splice(0, 1, { key: SETTINGS_KEYS.TVMAZE_POSTERS, value: 'true' });
    await expect(read()).resolves.toMatchObject({ anilist: false, tvmaze: true });
  });

  it('keeps TVmaze attribution after the provider is switched off', async () => {
    mocks.credential.mockResolvedValue({ source: 'none', value: '', adminOverride: 'none' });
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
    const handler = (await import('../server/api/admin/artwork-enrichment/settings.put')).default;
    mocks.body = { tvmaze: true };
    await handler({} as Parameters<typeof handler>[0]);
    expect(mocks.writes).toHaveBeenLastCalledWith({ tvmaze_posters: 'true', tvmaze_credit: 'true' });
    mocks.body = { tvmaze: false };
    await handler({} as Parameters<typeof handler>[0]);
    expect(mocks.writes).toHaveBeenLastCalledWith({ tvmaze_posters: 'false' });
  });

  it('writes the settings together without returning or logging the credential', async () => {
    mocks.credential.mockResolvedValue({ source: 'admin', value: 'fixture-key', adminOverride: 'readable' });
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
    const handler = (await import('../server/api/admin/artwork-enrichment/settings.put')).default;
    const response = await handler({} as Parameters<typeof handler>[0]);
    expect(mocks.writes).toHaveBeenCalledExactlyOnceWith({
      anilist_posters: 'true', tvmaze_posters: 'false', posters: 'true', banners: 'false', credential: 'encrypted-fixture',
    });
    expect(response).toEqual({
      posters: true,
      banners: false,
      tmdbConfigured: true,
      tmdbSource: 'admin',
      tmdbAdminOverride: 'readable',
    });
    expect(mocks.audit.mock.calls[0]?.[2].metadata).toEqual({
      anilist: true, tvmaze: false, posters: true, banners: false, tmdbCredential: 'updated',
    });
  });

  it('reports an unreadable saved override separately from the usable runtime key', async () => {
    mocks.credential.mockResolvedValue({ source: 'runtime', value: 'runtime-key', adminOverride: 'unreadable' });
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
    const handler = (await import('../server/api/admin/artwork-enrichment/settings.get')).default;

    await expect(handler({} as Parameters<typeof handler>[0])).resolves.toEqual({
      posters: true,
      banners: false,
      tmdbConfigured: true,
      tmdbSource: 'runtime',
      tmdbAdminOverride: 'unreadable',
    });
  });
});
