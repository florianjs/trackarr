import { beforeAll, beforeEach, afterAll, expect, describe, it, vi } from 'vitest';

const HASH = 'a'.repeat(40);
const m = vi.hoisted(() => ({ member: vi.fn(), rows: vi.fn(), personalize: vi.fn() }));

vi.mock('../server/db', () => ({
  schema: { torrents: {} },
  db: { select: () => ({ from: () => ({ where: () => ({ limit: m.rows }) }) }) },
}));
vi.mock('../server/utils/demo', () => ({ requireTorrentDownloads: () => {} }));
vi.mock('../server/utils/announce', () => ({ trackerBackupUrls: () => [] }));
vi.mock('../server/utils/torrentDownload', () => ({ personalizeTorrent: m.personalize }));
vi.mock('../server/utils/uploaderAuth', () => ({ requireUploader: m.member }));
vi.mock('../server/api/torznab/utils/auth', () => ({ authenticateTorznab: m.member }));
vi.mock('../server/utils/rateLimit', () => ({ rateLimit: async () => {} }));
vi.mock('../server/utils/torznabSettings', () => ({
  getTorznabEnabled: async () => true,
  getTorznabRateLimitOptions: async () => ({}),
  getTorznabEnableLogging: async () => false,
}));
vi.mock('../server/utils/torznabStats', () => ({
  logTorznabRequest: async () => {},
  isTorznabUserBlocked: async () => ({ blocked: false }),
  trackRateLimitHit: async () => {},
}));

type Handler = (event: object) => Promise<unknown>;
const handlers: Record<string, Handler> = {};

beforeAll(async () => {
  vi.stubGlobal('defineEventHandler', (handler: Handler) => handler);
  vi.stubGlobal('createError', (args: object) => Object.assign(new Error(), args));
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { trackerHttpUrl: 'http://tracker.test' } }));
  vi.stubGlobal('getRouterParam', () => HASH);
  vi.stubGlobal('getQuery', () => ({ id: HASH }));
  vi.stubGlobal('getHeader', () => undefined);
  vi.stubGlobal('setHeader', () => {});
  handlers.browser = (await import('../server/api/torrents/[hash]/download.get')).default as unknown as Handler;
  handlers.torznab = (await import('../server/api/torznab/download.get')).default as unknown as Handler;
});
afterAll(() => vi.unstubAllGlobals());

const actor = { id: 'alice', roleId: null, isAdmin: false, isModerator: false, passkey: 'p' };
const listing = {
  name: 'Release', torrentData: Buffer.from('raw'), isApproved: true, isActive: true,
  uploaderId: 'owner', downloadRoleIds: ['vip'],
};

describe.each(['browser', 'torznab'])('%s download of a restricted torrent', (path) => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.rows.mockResolvedValue([listing]);
    m.personalize.mockReturnValue(Buffer.from('personal'));
  });

  it.each([null, 'other'])('refuses a member with role %s, before building the file', async (roleId) => {
    m.member.mockResolvedValue({ ...actor, roleId });
    await expect(handlers[path]!({})).rejects.toMatchObject({ statusCode: 403 });
    expect(m.personalize).not.toHaveBeenCalled();
  });

  it.each([
    ['a member with an allowed role', { roleId: 'vip' }],
    ['the uploader', { id: 'owner' }],
    ['a moderator', { isModerator: true }],
    ['an admin', { isAdmin: true }],
  ])('serves %s', async (_, patch) => {
    m.member.mockResolvedValue({ ...actor, ...patch });
    expect(String(await handlers[path]!({}))).toBe('personal');
  });

  it('serves everyone when no role is listed', async () => {
    m.rows.mockResolvedValue([{ ...listing, downloadRoleIds: [] }]);
    m.member.mockResolvedValue(actor);
    expect(String(await handlers[path]!({}))).toBe('personal');
  });
});
