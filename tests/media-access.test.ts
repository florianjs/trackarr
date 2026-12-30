import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import demo from '../server/media/demo.json';
import { mediaMenu, Player } from '../server/media/session';

const auth = vi.hoisted(() => vi.fn());
const setting = vi.hoisted(() => vi.fn());
const free = vi.hoisted(() => vi.fn());
const results = vi.hoisted(() => vi.fn());
const member = vi.hoisted(() => vi.fn());
const right = vi.hoisted(() => vi.fn());
const twoFactor = vi.hoisted(() => vi.fn());

vi.mock('../server/utils/adminAuth', () => ({ requireAuthSession: auth, readAuthUser: member }));
vi.mock('../server/utils/memberRoles', () => ({ hasRolePermission: right }));
vi.mock('../server/utils/settings', () => ({
  SETTINGS_KEYS: { MEDIA_PLAYER: 'media_player' },
  getSettingFresh: setting, getMinRatio: () => 1, getFreeleechState: free, isStaffTwoFactorRequired: twoFactor,
}));
vi.mock('../server/utils/schemas', () => ({ validateParam: () => demo.hash, infoHashSchema: {} }));
vi.mock('../server/db', () => ({
  schema: { torrents: {}, users: {} },
  db: {
    select: () => ({ from: () => ({ where: results }) }),
    query: { panicState: { findFirst: async () => ({ isEncrypted: false }) } },
  },
}));

const event = {} as never;
const policy = { enabled: true, percent: 50, billing: 'pieces', intro: false };
const listing = { isActive: true, isApproved: true, uploaderId: 'owner', torrentData: Buffer.from(demo.torrent, 'base64') };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('createError', (args: object) => Object.assign(new Error(), args));
  auth.mockResolvedValue({ user: { id: 'alice' } });
  member.mockResolvedValue({ sessionVersion: 1 });
  setting.mockResolvedValue(JSON.stringify(policy));
  free.mockResolvedValue({ active: false });
  right.mockResolvedValue(true);
  twoFactor.mockResolvedValue(false);
  results.mockResolvedValue([listing]);
});
afterEach(() => vi.unstubAllGlobals());

it('requires membership and an enabled player before reading torrent data', async () => {
  auth.mockRejectedValueOnce(new Error('signed out'));
  await expect(mediaMenu(event)).rejects.toThrow('signed out');
  setting.mockResolvedValue(null);
  await expect(mediaMenu(event)).rejects.toMatchObject({ statusCode: 404 });
  expect(results).not.toHaveBeenCalled();
});

it('requires a role that can watch, before reading torrent data', async () => {
  right.mockResolvedValue(false);
  await expect(mediaMenu(event)).rejects.toMatchObject({ statusCode: 404 });
  expect(right).toHaveBeenCalledWith({ id: 'alice' }, 'canWatch');
  expect(results).not.toHaveBeenCalled();
});

it('stops a running playback when the role loses access', async () => {
  free.mockResolvedValue({ active: true });
  const { userId, source, policy } = await mediaMenu(event);
  const player = new Player(userId, source, source.files[0]!, policy, 1);
  try {
    vi.stubGlobal('getRouterParam', () => player.id);
    results.mockResolvedValue([{ active: true, approved: true }]);
    member.mockResolvedValue({ sessionVersion: 1, isModerator: false });
    expect(await Player.get(event)).toBe(player);
    right.mockResolvedValue(false);
    await expect(Player.get(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(right).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'alice', isModerator: false }), 'canWatch');
    expect(player.lifetime.signal.aborted).toBe(true);
  } finally { player.close(); }
});

it('stops a playback on its own, without another request from the member', async () => {
  free.mockResolvedValue({ active: true });
  const { userId, source, policy } = await mediaMenu(event);
  vi.useFakeTimers();
  const player = new Player(userId, source, source.files[0]!, policy, 1);
  try {
    results.mockResolvedValue([{ active: true, approved: true }]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(player.lifetime.signal.aborted).toBe(false);
    right.mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(player.lifetime.signal.aborted).toBe(true);
  } finally { player.close(); vi.useRealTimers(); }
});

it('treats staff without the required two-factor as members during playback', async () => {
  free.mockResolvedValue({ active: true });
  const { userId, source, policy } = await mediaMenu(event);
  const player = new Player(userId, source, source.files[0]!, policy, 1);
  try {
    vi.stubGlobal('getRouterParam', () => player.id);
    results.mockResolvedValue([{ active: true, approved: true }]);
    member.mockResolvedValue({ sessionVersion: 1, isAdmin: false, isModerator: true, totpEnabled: false });
    await Player.get(event);
    expect(right).toHaveBeenLastCalledWith({ id: 'alice', isAdmin: false, isModerator: true }, 'canWatch');
    twoFactor.mockResolvedValue(true);
    await Player.get(event);
    expect(right).toHaveBeenLastCalledWith({ id: 'alice', isAdmin: false, isModerator: false }, 'canWatch');
  } finally { player.close(); }
});

it('refuses withdrawn, unapproved and missing releases', async () => {
  for (const patch of [{ isActive: false }, { isApproved: false }, { torrentData: null }]) {
    results.mockResolvedValueOnce([{ ...listing, ...patch }]);
    await expect(mediaMenu(event)).rejects.toMatchObject({ statusCode: 404 });
  }
});

it('enforces minimum ratio and respects freeleech and the uploader exemption', async () => {
  results.mockResolvedValueOnce([listing]).mockResolvedValueOnce([{ up: 1, down: 10 }]);
  await expect(mediaMenu(event)).rejects.toMatchObject({ statusCode: 403 });
  free.mockResolvedValueOnce({ active: true });
  expect((await mediaMenu(event)).policy.percent).toBe(0);
  auth.mockResolvedValueOnce({ user: { id: 'owner' } });
  expect((await mediaMenu(event)).policy.percent).toBe(50);
  setting.mockResolvedValue(JSON.stringify({ ...policy, percent: 0 }));
  expect((await mediaMenu(event)).policy.percent).toBe(0);
});

it('binds playback to its member and stops a revoked session', async () => {
  free.mockResolvedValue({ active: true });
  const { userId, source, policy } = await mediaMenu(event);
  const player = new Player(userId, source, source.files[0]!, policy, 1);
  try {
    vi.stubGlobal('getRouterParam', () => player.id);
    auth.mockResolvedValueOnce({ user: { id: 'someone-else' } });
    await expect(Player.get(event)).rejects.toMatchObject({ statusCode: 404 });
    results.mockResolvedValue([{ active: true, approved: true }]);
    expect(await Player.get(event)).toBe(player);
    member.mockResolvedValueOnce({ sessionVersion: 2 });
    await expect(Player.get(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(player.lifetime.signal.aborted).toBe(true);
  } finally { player.close(); }
});

it('refuses playback of a release restricted to other roles', async () => {
  free.mockResolvedValue({ active: true });
  results.mockResolvedValue([{ ...listing, downloadRoleIds: ['vip'] }]);
  const as = (roleId: string | null) => ({ context: { authUser: { roleId } } }) as never;
  await expect(mediaMenu(as(null))).rejects.toMatchObject({ statusCode: 404 });
  await expect(mediaMenu(as('other'))).rejects.toMatchObject({ statusCode: 404 });
  expect((await mediaMenu(as('vip'))).userId).toBe('alice');
  auth.mockResolvedValueOnce({ user: { id: 'owner' } });
  expect((await mediaMenu(as(null))).userId).toBe('owner');
  auth.mockResolvedValueOnce({ user: { id: 'alice', isModerator: true } });
  expect((await mediaMenu(as(null))).userId).toBe('alice');
});

it('stops a running playback when the release becomes restricted', async () => {
  free.mockResolvedValue({ active: true });
  const { userId, source, policy } = await mediaMenu(event);
  const player = new Player(userId, source, source.files[0]!, policy, 1);
  try {
    vi.stubGlobal('getRouterParam', () => player.id);
    results.mockResolvedValue([{ active: true, approved: true, uploaderId: 'owner', downloadRoleIds: ['vip'] }]);
    member.mockResolvedValue({ sessionVersion: 1, roleId: 'vip' });
    expect(await Player.get(event)).toBe(player);
    member.mockResolvedValue({ sessionVersion: 1, roleId: null });
    await expect(Player.get(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(player.lifetime.signal.aborted).toBe(true);
  } finally { player.close(); }
});
