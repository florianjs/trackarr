import { afterEach, describe, expect, it, vi } from 'vitest';

describe('profile privacy API', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('omits profile fields hidden from a regular member', async () => {
    const user = {
      id: 'target', username: 'Target', isAdmin: false, isModerator: false,
      uploaded: 500, downloaded: 200, createdAt: new Date('2024-01-01'),
      lastSeen: new Date('2025-01-01'), avatarUrl: null,
    };
    vi.doMock('../server/db', () => ({
      db: {
        query: {
          users: { findFirst: vi.fn().mockResolvedValue(user) },
          memberPreferences: { findFirst: vi.fn().mockResolvedValue({
            privateProfile: false,
            profilePrivacy: {
              lastSeen: 'staff', stats: 'onlyMe', uploads: 'members',
              trophiesShowcase: 'onlyMe', bio: 'staff', forumStats: 'onlyMe',
            },
          }) },
        },
        select: vi.fn(),
      },
      schema: {
        users: { id: 'users.id' },
        memberPreferences: { userId: 'member_preferences.user_id' },
        torrents: { uploaderId: 'torrents.uploader_id', isApproved: 'torrents.is_approved' },
        memberCosmetics: { type: 'member_cosmetics.type', variant: 'member_cosmetics.variant', userId: 'member_cosmetics.user_id' },
      },
    }));
    vi.doMock('drizzle-orm', async importOriginal => ({
      ...await importOriginal(),
      and: vi.fn(),
      eq: vi.fn(),
    }));
    vi.doMock('../server/utils/cosmetics', () => ({ equippedStyles: vi.fn() }));
    vi.doMock('../server/utils/trophies', () => ({
      trophiesEnabled: vi.fn(), ownedTrophies: vi.fn(),
    }));
    vi.stubGlobal('defineEventHandler', handler => handler);
    vi.stubGlobal('setHeader', vi.fn());
    vi.stubGlobal('requireAuthSession', () => ({ user: { id: 'viewer', isAdmin: false, isModerator: false } }));
    vi.stubGlobal('getRouterParams', () => ({ id: 'target' }));

    const { default: getProfile } = await import('../server/api/users/[id].get');
    const response = await getProfile({} as never);

    expect(response).toEqual({
      id: 'target',
      username: 'Target',
      isAdmin: false,
      isModerator: false,
      avatarUrl: null,
      privateProfile: false,
    });
  });

  it('rejects upload requests when the owner restricts uploads', async () => {
    const forbidden = Object.assign(new Error('Uploads are private'), { statusCode: 403 });
    vi.doMock('../server/db', () => ({
      db: {
        query: {
          users: { findFirst: vi.fn().mockResolvedValue({ id: 'target' }) },
          memberPreferences: { findFirst: vi.fn().mockResolvedValue({
            privateProfile: false,
            profilePrivacy: { uploads: 'onlyMe' },
          }) },
        },
      },
      schema: {
        users: { id: 'users.id' },
        memberPreferences: { userId: 'member_preferences.user_id' },
        torrents: { uploaderId: 'torrents.uploader_id', isApproved: 'torrents.is_approved' },
      },
    }));
    vi.doMock('drizzle-orm', async importOriginal => ({
      ...await importOriginal(),
      and: vi.fn(),
      eq: vi.fn(),
      desc: vi.fn(),
      sql: vi.fn(),
    }));
    vi.doMock('../server/redis/cache', () => ({ getStatsMany: vi.fn() }));
    vi.stubGlobal('defineEventHandler', handler => handler);
    vi.stubGlobal('requireAuthSession', () => ({ user: { id: 'viewer', isAdmin: false, isModerator: false } }));
    vi.stubGlobal('getRouterParams', () => ({ id: 'target' }));
    vi.stubGlobal('getQuery', () => ({}));
    vi.stubGlobal('createError', (fields: object) => Object.assign(new Error(), fields));

    const { default: getUploads } = await import('../server/api/users/[id]/uploads.get');
    await expect(getUploads({} as never)).rejects.toMatchObject(forbidden);
  });
});
