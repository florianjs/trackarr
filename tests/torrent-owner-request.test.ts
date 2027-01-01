import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { changeTorrentOwner } from '../server/utils/torrentOwnerRequest';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(), limit: vi.fn(), transfer: vi.fn(), invalidate: vi.fn(),
}));
vi.mock('../server/utils/adminAuth', () => ({ requireAdminSession: mocks.authorize }));
vi.mock('../server/utils/rateLimit', () => ({ rateLimit: mocks.limit, RATE_LIMITS: { admin: 'admin' } }));
vi.mock('../server/utils/torrentOwner', () => ({ transferTorrents: mocks.transfer }));
vi.mock('../server/utils/adminLog', () => ({ recordAdminActions: vi.fn() }));
vi.mock('../server/tracker/client', () => ({ invalidateTrackerTorrentCache: mocks.invalidate }));

const event = {} as Parameters<typeof changeTorrentOwner>[0];
const first = 'a'.repeat(40);
const second = 'b'.repeat(40);

beforeEach(() => {
  mocks.authorize.mockResolvedValue({ user: { id: 'admin' } });
  vi.stubGlobal('getRouterParam', () => first.toUpperCase());
  vi.stubGlobal('readBody', () => ({ user: '@Bob', infoHashes: [first, second] }));
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it.each(['single', 'bulk'] as const)('charges one admin request for a %s transfer and clears only changed entries', async mode => {
  const uploader = { id: 'b', username: 'Bob' };
  const skipped = mode === 'bulk' ? 1 : 0;
  mocks.transfer.mockResolvedValue({ uploader, transfers: [{ infoHash: first }], skipped });
  expect(await changeTorrentOwner(event, mode)).toEqual({ success: true, uploader, count: 1, skipped });
  expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(event, 'admin');
  expect(mocks.transfer).toHaveBeenCalledExactlyOnceWith(
    mode === 'bulk' ? [first, second] : first, { by: 'username', username: 'Bob' }, expect.any(Function),
  );
  expect(mocks.invalidate).toHaveBeenCalledExactlyOnceWith(first);
});

it.each(['single', 'bulk'] as const)('refuses %s transfers before charging the admin quota for non-admins', async mode => {
  mocks.authorize.mockRejectedValue({ statusCode: 403 });
  await expect(changeTorrentOwner(event, mode)).rejects.toMatchObject({ statusCode: 403 });
  expect(mocks.limit).not.toHaveBeenCalled();
  expect(mocks.transfer).not.toHaveBeenCalled();
});

it('does not write or invalidate on a rate-limited batch', async () => {
  mocks.limit.mockRejectedValue({ statusCode: 429 });
  await expect(changeTorrentOwner(event, 'bulk')).rejects.toMatchObject({ statusCode: 429 });
  expect(mocks.transfer).not.toHaveBeenCalled();
  expect(mocks.invalidate).not.toHaveBeenCalled();
});
