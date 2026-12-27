import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import bencode from 'bencode';
import demo from '../server/media/demo.json';

const { admin, transaction, audit, invalidate } = vi.hoisted(() => ({
  admin: vi.fn(), transaction: vi.fn(), audit: vi.fn(), invalidate: vi.fn(),
}));
vi.mock('../server/utils/adminAuth', () => ({ requireAdminSession: admin }));
vi.mock('../server/utils/adminLog', () => ({ logAdminAction: audit }));
vi.mock('../server/utils/panic', () => ({ PANIC_LOCK_ID: 1 }));
vi.mock('../server/tracker/client', () => ({ invalidateTrackerTorrents: invalidate }));
vi.mock('../server/db', () => ({
  schema: { torrents: {}, torrentStats: {}, panicState: {} }, db: { transaction },
}));

const event = { context: { authUser: { passkey: 'only-for-the-seedbox' } } } as never;
const insert = vi.fn(() => ({ onConflictDoNothing: vi.fn() }));
const state = vi.fn();
const film = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('defineEventHandler', handler => handler);
  vi.stubGlobal('createError', (args: object) => Object.assign(new Error(), args));
  vi.stubGlobal('setHeader', vi.fn());
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { trackerHttpUrl: 'https://demo.test/announce' } }));
  vi.stubEnv('TRACKARR_DEMO', 'true');
  vi.stubEnv('TRACKER_BACKUP_HTTP_URLS', '');
  admin.mockResolvedValue({ user: { id: 'admin' } });
  state.mockResolvedValue([]);
  film.mockResolvedValue([{ active: true, approved: true }]);
  transaction.mockImplementation(run => run({
    execute: vi.fn(),
    select: () => ({ from: () => ({ limit: state, where: film }) }),
    insert: () => ({ values: insert }),
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('requires a demo administrator before creating any records', async () => {
  const { default: seed } = await import('../server/api/admin/media-demo.post');
  admin.mockRejectedValueOnce(new Error('forbidden'));
  await expect(seed(event)).rejects.toThrow('forbidden');
  vi.stubEnv('TRACKARR_DEMO', 'false');
  await expect(seed(event)).rejects.toMatchObject({ statusCode: 404 });
  expect(transaction).not.toHaveBeenCalled();
});

it('refuses panic mode and never reactivates a withdrawn film', async () => {
  const { default: seed } = await import('../server/api/admin/media-demo.post');
  state.mockResolvedValueOnce([{ isEncrypted: true }]);
  await expect(seed(event)).rejects.toMatchObject({ statusCode: 503 });
  expect(insert).not.toHaveBeenCalled();
  film.mockResolvedValueOnce([{ active: false, approved: true }]);
  await expect(seed(event)).rejects.toMatchObject({ statusCode: 409 });
  expect(invalidate).not.toHaveBeenCalled();
});

it('stores the pinned metadata without an announce and personalizes only the response', async () => {
  const { default: seed } = await import('../server/api/admin/media-demo.post');
  const response = await seed(event);
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({
    infoHash: demo.hash, torrentData: Buffer.from(demo.torrent, 'base64'), uploaderId: 'admin',
  }));
  expect(Buffer.from(bencode.decode(response).announce).toString())
    .toBe('https://demo.test/announce?passkey=only-for-the-seedbox');
  expect(invalidate).toHaveBeenCalledOnce();
  expect(audit).toHaveBeenCalledWith(event, { id: 'admin' }, expect.objectContaining({ action: 'media.demo.seed' }));
});
