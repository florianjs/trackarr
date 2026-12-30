import { describe, it, expect } from 'vitest';
import { canDownloadTorrent, canEditContent, canMoveTopic } from '../shared/utils/contentRights';

const author = { id: 'a', isAdmin: false, isModerator: false };
const other = { id: 'b', isAdmin: false, isModerator: false };
const mod = { id: 'm', isAdmin: false, isModerator: true };
const admin = { id: 'x', isAdmin: true, isModerator: false };
const post = { authorId: 'a' };

describe('canEditContent', () => {
  it('lets authors edit their own content', () => {
    expect(canEditContent(author, post)).toBe(true);
    expect(canEditContent(other, post)).toBe(false);
    expect(canEditContent(null, post)).toBe(false);
  });

  it('freezes authors in a locked topic', () => {
    expect(canEditContent(author, post, { locked: true })).toBe(false);
  });

  it('lets staff edit anything, locked or orphaned', () => {
    expect(canEditContent(mod, post, { locked: true })).toBe(true);
    expect(canEditContent(admin, { authorId: null })).toBe(true);
    expect(canEditContent(author, { authorId: null })).toBe(false);
  });
});

describe('canMoveTopic', () => {
  it('is staff only', () => {
    expect(canMoveTopic(mod)).toBe(true);
    expect(canMoveTopic(admin)).toBe(true);
    expect(canMoveTopic(author)).toBe(false);
    expect(canMoveTopic(null)).toBe(false);
  });
});

describe('canDownloadTorrent', () => {
  const torrent = { uploaderId: 'owner', downloadRoleIds: ['role-vip'] as string[] };
  const member = { id: 'm1', roleId: null };
  const vip = { id: 'm2', roleId: 'role-vip' };
  const otherRole = { id: 'm3', roleId: 'role-other' };

  it('allows everyone when no role is restricted', () => {
    expect(canDownloadTorrent(member, { uploaderId: 'owner', downloadRoleIds: [] })).toBe(true);
    expect(canDownloadTorrent(member, { uploaderId: 'owner' })).toBe(true);
    expect(canDownloadTorrent(member, { uploaderId: 'owner', downloadRoleIds: null })).toBe(true);
  });

  it('restricts downloads to members holding an allowed role', () => {
    expect(canDownloadTorrent(vip, torrent)).toBe(true);
    expect(canDownloadTorrent(otherRole, torrent)).toBe(false);
    expect(canDownloadTorrent(member, torrent)).toBe(false);
  });

  it('always lets the uploader and staff download', () => {
    expect(canDownloadTorrent({ id: 'owner', roleId: null }, torrent)).toBe(true);
    expect(canDownloadTorrent({ id: 'm4', isModerator: true }, torrent)).toBe(true);
    expect(canDownloadTorrent({ id: 'm5', isAdmin: true }, torrent)).toBe(true);
  });
});
