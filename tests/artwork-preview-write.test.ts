import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';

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
vi.mock('../server/utils/secrets', () => ({ readSecret: () => 'preview-test-secret' }));

import { schema } from '../server/db';
import { parseArtworkPreviewToken } from '../server/utils/artworkRefresh';
import { replacePoster } from '../server/utils/posterAccess';

const release = { id: 'release', editor: { id: 'uploader' } };
const holdRevision = '2e8a35c0-09c7-4cb7-87d0-247bdc0f1fc0';
const holdCreatedAt = '2026-01-01T00:00:00.001Z';
const expected = { artwork: null, categoryId: 'film', tmdbId: 42, media: 'movie' as const, holdRevision };
const replacement = { name: 'review-poster.webp', data: Buffer.from('fixture') };

function signedPreview(payload: object) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', 'preview-test-secret')
    .update('artwork-preview:1:').update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function databaseState(overrides: { holdRevision?: string; heldAt?: string; newznabId?: number } = {}) {
  const rows = new Map<unknown, unknown[]>([
    [schema.panicState, []],
    [schema.torrents, [{ previous: null, tmdbId: 42, categoryId: 'film' }]],
    [schema.categories, [{ newznabId: overrides.newznabId ?? 2000 }]],
    [schema.torrentArtworkHolds, [{
      revision: overrides.holdRevision ?? holdRevision,
      createdAt: new Date(overrides.heldAt ?? holdCreatedAt),
    }]],
  ]);
  mocks.transaction.mockImplementation(async handler => handler({
    execute: vi.fn().mockResolvedValue(undefined),
    select: () => ({ from: (table: unknown) => ({
      limit: () => Promise.resolve(rows.get(table)),
      where: () => Object.assign(Promise.resolve(rows.get(table)), {
        for: () => Promise.resolve(rows.get(table)),
        limit: () => Promise.resolve(rows.get(table)),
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
    databaseState({ holdRevision: 'f9519e6f-e4a2-43ea-af09-f127162e6c62' });
    await expect(replacePoster(release, replacement, 'poster', { expected, clearHold: true }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.insertArtwork).not.toHaveBeenCalled();
    expect(mocks.deleteHold).not.toHaveBeenCalled();
  });

  it('refuses the preview when the same category has switched media kinds', async () => {
    databaseState({ newznabId: 5000 });
    await expect(replacePoster(release, replacement, 'poster', { expected, clearHold: true }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.writeArtwork).not.toHaveBeenCalled();
  });

  it('replaces artwork and clears the hold when the inspected state still matches', async () => {
    databaseState();
    await replacePoster(release, replacement, 'poster', { expected, clearHold: true });
    expect(mocks.insertArtwork).toHaveBeenCalledOnce();
    expect(mocks.writeArtwork).toHaveBeenCalledOnce();
    expect(mocks.deleteHold).toHaveBeenCalledOnce();
  });

  it('refuses a renewed hold even when its timestamp matches the preview', async () => {
    databaseState({
      holdRevision: 'f9519e6f-e4a2-43ea-af09-f127162e6c62',
      heldAt: holdCreatedAt,
    });
    await expect(replacePoster(release, replacement, 'poster', { expected, clearHold: true }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.deleteHold).not.toHaveBeenCalled();
  });

  it('invalidates a validly signed version 1 preview token', () => {
    const token = signedPreview({
      version: 1,
      torrentId: 'release',
      kind: 'poster',
      tmdbId: 42,
      categoryId: 'film',
      media: 'movie',
      artwork: null,
      heldAt: holdCreatedAt,
      expiresAt: Date.now() + 60_000,
    });
    expect(() => parseArtworkPreviewToken(token)).toThrow(expect.objectContaining({ statusCode: 409 }));
  });
});
