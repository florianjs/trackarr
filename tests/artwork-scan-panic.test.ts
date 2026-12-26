import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  evaluate: vi.fn().mockResolvedValue(1),
  artworkWrite: vi.fn(),
  transactionGate: vi.fn().mockResolvedValue(undefined),
  reserveBudget: vi.fn().mockResolvedValue('reserved'),
  slots: { posterEligible: true, bannerEligible: false },
  coversEnabled: false,
  downloadPoster: vi.fn().mockResolvedValue(Buffer.from('fixture')),
  downloadBackdrop: vi.fn().mockResolvedValue(Buffer.from('fixture')),
  cacheEpoch: vi.fn(),
}));
vi.mock('../server/db', async () => {
  const schema = await import('../server/db/schema');
  const row = {
    id: 'release', tmdbId: 42, categoryId: 'film', newznabId: 2000,
    poster: null, banner: null,
  };
  const query = {
    innerJoin: () => query,
    where: () => query,
    orderBy: () => query,
    limit: async () => [{ ...row, ...mocks.slots }],
  };
  return {
    schema,
    db: {
      select: () => ({ from: (table: unknown) => table === schema.panicState
        ? { limit: async () => [{ encrypted: false }] }
        : query }),
      transaction: async (run: (tx: object) => unknown) => {
        await mocks.transactionGate();
        return run({
          execute: vi.fn(),
          select: () => ({ from: () => ({ limit: async () => [{ isEncrypted: true }] }) }),
          update: mocks.artworkWrite,
        });
      },
    },
  };
});
vi.mock('../server/redis/client', () => ({
  redis: {
    eval: mocks.evaluate,
    get: vi.fn().mockResolvedValue(null),
    getBuffer: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue('OK'),
    pttl: vi.fn().mockResolvedValue(-2),
  },
}));
vi.mock('../server/utils/settings', () => ({
  getArtworkEnrichmentSettings: async () => ({ posters: true, banners: mocks.coversEnabled, rateLimit: 10 }),
  getSetting: async () => null,
  getSettingFresh: async () => null,
  SETTINGS_KEYS: {},
}));
vi.mock('../server/utils/panic', () => ({ PANIC_LOCK_ID: 1 }));
vi.mock('../server/utils/artworkCache', () => ({
  artworkCacheEpoch: mocks.cacheEpoch,
  withArtworkCache: async (_epoch: number, operation: () => Promise<unknown>) => operation(),
}));
vi.mock('../server/utils/artworkBudget', () => ({
  artworkBudgetWindow: () => 1,
  getArtworkBudgetUsed: async () => 0,
  reserveArtworkBudget: mocks.reserveBudget,
}));
vi.mock('../server/utils/artworkHold', () => ({ artworkHoldAbsent: () => undefined }));
vi.mock('../server/utils/poster', () => ({ optimizePoster: async () => Buffer.from('fixture') }));
vi.mock('../server/utils/tmdb', () => ({
  tmdbEnabled: async () => true,
  findTmdbTitle: async () => ({ posterPath: '/fixture.jpg', backdropPath: '/fixture-cover.jpg' }),
  downloadTmdbPoster: mocks.downloadPoster,
  downloadTmdbBackdrop: mocks.downloadBackdrop,
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mocks.transactionGate.mockResolvedValue(undefined);
  mocks.reserveBudget.mockResolvedValue('reserved');
  mocks.cacheEpoch.mockReset();
  mocks.cacheEpoch.mockResolvedValue(0);
  mocks.slots = { posterEligible: true, bannerEligible: false };
  mocks.coversEnabled = false;
});

it('skips a held poster before making the provider request for an eligible cover', async () => {
  vi.stubGlobal('createError', (fields: object) => Object.assign(new Error(), fields));
  mocks.slots = { posterEligible: false, bannerEligible: true };
  mocks.coversEnabled = true;
  const { runArtworkEnrichment } = await import('../server/utils/artworkEnrichment');

  await runArtworkEnrichment(1, 10, 'manual', { token: 'worker' });

  expect(mocks.downloadPoster).not.toHaveBeenCalled();
  expect(mocks.downloadBackdrop).toHaveBeenCalledOnce();
});

describe('artwork scan emergency protection', () => {
  it('does not contact the provider when the durable reservation fails', async () => {
    vi.stubGlobal('createError', (fields: object) => Object.assign(new Error(), fields));
    mocks.reserveBudget.mockRejectedValueOnce(new Error('Budget storage unavailable'));
    const { runArtworkEnrichment } = await import('../server/utils/artworkEnrichment');

    await expect(runArtworkEnrichment(1, 10, 'manual', { token: 'worker' }))
      .rejects.toThrow('Budget storage unavailable');
    expect(mocks.downloadPoster).not.toHaveBeenCalled();
    expect(mocks.downloadBackdrop).not.toHaveBeenCalled();
  });

  it('reports the refusal when protection activates before the last release is stored', async () => {
    vi.stubGlobal('createError', (fields: object) => Object.assign(new Error(), fields));
    mocks.cacheEpoch.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    const { runArtworkEnrichment } = await import('../server/utils/artworkEnrichment');

    await expect(runArtworkEnrichment(1, 10, 'manual', { token: 'worker' }))
      .resolves.toMatchObject({ panic: true, processed: 0, added: 0 });
    expect(mocks.artworkWrite).not.toHaveBeenCalled();
    const states = mocks.evaluate.mock.calls
      .filter(call => call[3] === 'artwork:enrichment:scan')
      .map(call => JSON.parse(String(call[5])).state);
    expect(states).toEqual(['running', 'failed']);
  });

  it('keeps renewing ownership while the write is waiting for its transaction', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('createError', (fields: object) => Object.assign(new Error(), fields));
    mocks.cacheEpoch.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    const { runArtworkEnrichment } = await import('../server/utils/artworkEnrichment');
    let resume!: () => void;
    mocks.transactionGate.mockImplementation(() => new Promise<void>(resolve => { resume = resolve; }));
    const pass = runArtworkEnrichment(1, 10, 'manual', { token: 'worker' });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.transactionGate).toHaveBeenCalledOnce();
    const renewals = () => mocks.evaluate.mock.calls.filter(call => String(call[0]).includes('pexpire')).length;
    const before = renewals();
    await vi.advanceTimersByTimeAsync(70_000);
    expect(renewals() - before).toBeGreaterThanOrEqual(3);
    resume();
    await expect(pass).resolves.toMatchObject({ panic: true });
    const finished = renewals();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(renewals()).toBe(finished);
  });
});
