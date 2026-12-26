import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  writeArtwork: vi.fn(),
  insertArtwork: vi.fn(),
  deleteHold: vi.fn(),
}));
vi.mock('../server/db', async () => ({
  schema: await import('../server/db/schema'),
  db: { transaction: mocks.transaction },
}));
vi.mock('../server/utils/adminAuth', () => ({ requireAuthSession: vi.fn() }));
vi.mock('../server/utils/panic', () => ({ PANIC_LOCK_ID: 1 }));
vi.mock('../server/utils/rateLimit', () => ({ rateLimit: vi.fn(), RATE_LIMITS: {} }));

import { schema } from '../server/db';
import { replacePoster } from '../server/utils/posterAccess';

const heldAt = '2026-01-01T00:00:00.001Z';
const expected = { artwork: null, categoryId: 'film', tmdbId: 42, media: 'movie' as const, heldAt };
const replacement = { name: 'review-poster.webp', data: Buffer.from('fixture') };

function databaseState(overrides: { heldAt?: string; newznabId?: number } = {}) {
  const rows = new Map<unknown, unknown[]>([
    [schema.panicState, []],
    [schema.torrents, [{ previous: null, tmdbId: 42, categoryId: 'film' }]],
    [schema.categories, [{ newznabId: overrides.newznabId ?? 2000 }]],
    [schema.torrentArtworkHolds, [{ createdAt: new Date(overrides.heldAt ?? heldAt) }]],
  ]);
  mocks.transaction.mockImplementation(async handler => handler({
    execute: vi.fn().mockResolvedValue(undefined),
    select: () => ({ from: (table: unknown) => ({
      limit: () => Promise.resolve(rows.get(table)),
      where: () => Object.assign(Promise.resolve(rows.get(table)), {
        for: () => Promise.resolve(rows.get(table)),
      }),
    }) }),
    insert: () => ({ values: mocks.insertArtwork }),
    update: () => ({ set: () => ({ where: mocks.writeArtwork }) }),
    delete: () => ({ where: mocks.deleteHold }),
  }));
}

describe('applying an inspected artwork', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('createError', (fields: object) => Object.assign(new Error(), fields));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('refuses to clear a hold renewed after the preview', async () => {
    databaseState({ heldAt: '2026-01-01T00:00:00.002Z' });
    await expect(replacePoster('release', replacement, 'poster', { expected, clearHold: true }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.insertArtwork).not.toHaveBeenCalled();
    expect(mocks.deleteHold).not.toHaveBeenCalled();
  });

  it('refuses the preview when the same category has switched media kinds', async () => {
    databaseState({ newznabId: 5000 });
    await expect(replacePoster('release', replacement, 'poster', { expected, clearHold: true }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.writeArtwork).not.toHaveBeenCalled();
  });

  it('replaces artwork and clears the hold when the inspected state still matches', async () => {
    databaseState();
    await replacePoster('release', replacement, 'poster', { expected, clearHold: true });
    expect(mocks.insertArtwork).toHaveBeenCalledOnce();
    expect(mocks.writeArtwork).toHaveBeenCalledOnce();
    expect(mocks.deleteHold).toHaveBeenCalledOnce();
  });
});
