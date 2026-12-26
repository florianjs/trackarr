import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  tx: { execute: vi.fn() },
  readSetting: vi.fn(),
  writeSetting: vi.fn(),
  readProgress: vi.fn(),
  audit: vi.fn(),
  body: { paused: true } as { paused: boolean; previous?: boolean },
}));

vi.mock('../server/db', () => ({ db: { transaction: (run: (tx: object) => unknown) => run(mocks.tx) }, schema: {} }));
vi.mock('../server/redis/client', () => ({ redis: { mget: mocks.readProgress } }));
vi.mock('../server/utils/settings', () => ({
  SETTINGS_KEYS: { ARTWORK_ENRICHMENT_PAUSED: 'artwork_enrichment_paused' },
  getSettingFresh: mocks.readSetting,
  setSetting: mocks.writeSetting,
}));
vi.mock('../server/utils/adminAuth', () => ({ requireAdminSession: async () => ({ user: { id: 'admin' } }) }));
vi.mock('../server/utils/adminLog', () => ({ logAdminAction: mocks.audit }));
vi.mock('../server/utils/schemas', () => ({
  validateBody: (_event: unknown, schema: { parse: (value: unknown) => unknown }) => schema.parse(mocks.body),
}));
vi.mock('../server/utils/panic', () => ({ PANIC_LOCK_ID: 1 }));
vi.mock('../server/utils/poster', () => ({}));
vi.mock('../server/utils/tmdb', () => ({
  tmdbEnabled: vi.fn(),
  findTmdbTitle: vi.fn(),
  downloadTmdbPoster: vi.fn(),
  downloadTmdbBackdrop: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('admin artwork scan control', () => {
  it.each([true, false])('confirms and audits a pause change to %s without reading Redis', async paused => {
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
    mocks.body = { paused };
    mocks.readProgress.mockRejectedValue(new Error('Redis unavailable'));
    const handler = (await import('../server/api/admin/artwork-enrichment/scan.put')).default;

    await expect(handler({} as Parameters<typeof handler>[0])).resolves.toEqual({ paused });
    expect(mocks.writeSetting).toHaveBeenCalledExactlyOnceWith('artwork_enrichment_paused', String(paused), mocks.tx);
    expect(mocks.audit.mock.calls[0]?.[2].metadata).toEqual({ paused });
    expect(mocks.writeSetting).toHaveBeenCalledBefore(mocks.audit);
    expect(mocks.readProgress).not.toHaveBeenCalled();
  });

  it('rejects a stale change without writing or auditing it', async () => {
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
    vi.stubGlobal('createError', (input: object) => Object.assign(new Error(), input));
    mocks.body = { paused: true, previous: false };
    mocks.readSetting.mockResolvedValue('true');
    const handler = (await import('../server/api/admin/artwork-enrichment/scan.put')).default;
    await expect(handler({} as Parameters<typeof handler>[0])).rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.writeSetting).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it('returns the saved pause state when progress is unavailable', async () => {
    mocks.readSetting.mockResolvedValue('true');
    mocks.readProgress.mockRejectedValue(new Error('Redis unavailable'));
    const { getArtworkScanStatus } = await import('../server/utils/artworkEnrichment');

    await expect(getArtworkScanStatus()).resolves.toEqual({
      paused: true,
      scan: null,
      progressUnavailable: true,
    });
  });
});
