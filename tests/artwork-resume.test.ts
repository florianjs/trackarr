import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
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
import { resumeArtworkEnrichment } from '../server/utils/posterAccess';

const release = { id: 'release', editor: { id: 'uploader' } };
const holdRevision = '2e8a35c0-09c7-4cb7-87d0-247bdc0f1fc0';
const holdCreatedAt = '2026-01-01T00:00:00.001Z';

function databaseState(currentHoldRevision = holdRevision, createdAt = holdCreatedAt) {
  const rows = new Map<unknown, unknown[]>([
    [schema.panicState, []],
    [schema.torrents, [{ id: 'release' }]],
    [schema.torrentArtworkHolds, currentHoldRevision ? [{ revision: currentHoldRevision, createdAt: new Date(createdAt) }] : []],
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
    delete: () => ({ where: mocks.deleteHold }),
  }));
}

describe('resuming artwork enrichment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('createError', (fields: object) => Object.assign(new Error(), fields));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('does not clear a hold renewed at the same timestamp after the editor inspected it', async () => {
    databaseState('f9519e6f-e4a2-43ea-af09-f127162e6c62', holdCreatedAt);
    await expect(resumeArtworkEnrichment(release, 'poster', holdRevision))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.deleteHold).not.toHaveBeenCalled();
  });

  it('clears the matching inspected hold', async () => {
    databaseState();
    await resumeArtworkEnrichment(release, 'poster', holdRevision);
    expect(mocks.deleteHold).toHaveBeenCalledOnce();
  });

  it('acknowledges a completed resume retry without another delete', async () => {
    databaseState('');
    await expect(resumeArtworkEnrichment(release, 'poster', holdRevision)).resolves.toBeUndefined();
    expect(mocks.deleteHold).not.toHaveBeenCalled();
  });
});
