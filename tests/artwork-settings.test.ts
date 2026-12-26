import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  writes: vi.fn(),
  audit: vi.fn(),
  setKey: vi.fn(() => 'encrypted-fixture'),
  credential: vi.fn(),
}));
vi.mock('../server/utils/adminAuth', () => ({ requireAdminSession: async () => ({ user: { id: 'admin' } }) }));
vi.mock('../server/utils/adminLog', () => ({ describeFields: () => 'Updated artwork', logAdminAction: mocks.audit }));
vi.mock('../server/utils/schemas', () => ({
  validateBody: (_event: unknown, schema: { parse: (value: unknown) => unknown }) =>
    schema.parse({ posters: true, banners: false, tmdbKey: 'fixture-key' }),
}));
vi.mock('../server/utils/settings', () => ({
  getArtworkEnrichmentSettings: async () => ({ posters: true, banners: false }),
  setSettings: mocks.writes,
  SETTINGS_KEYS: {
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
  mocks.writes.mockReset();
  mocks.audit.mockReset();
  mocks.credential.mockReset();
});

describe('admin artwork settings', () => {
  it('writes the settings together without returning or logging the credential', async () => {
    mocks.credential.mockResolvedValue({ source: 'admin', value: 'fixture-key', adminOverride: 'readable' });
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
    const handler = (await import('../server/api/admin/artwork-enrichment/settings.put')).default;
    const response = await handler({} as Parameters<typeof handler>[0]);
    expect(mocks.writes).toHaveBeenCalledExactlyOnceWith({
      posters: 'true', banners: 'false', credential: 'encrypted-fixture',
    });
    expect(response).toEqual({
      posters: true,
      banners: false,
      tmdbConfigured: true,
      tmdbSource: 'admin',
      tmdbAdminOverride: 'readable',
    });
    expect(mocks.audit.mock.calls[0]?.[2].metadata).toEqual({
      posters: true, banners: false, tmdbCredential: 'updated',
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
