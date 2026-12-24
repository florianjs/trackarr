import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminRoleSchema, catalogPresetsSchema } from '../../server/utils/schemas';
import { sceneChoices } from '../../shared/utils/profileScenes';

describe('member writes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('keeps profile scene updates on the authenticated account and limits changes to the chosen effect', async () => {
    const update = vi.fn();
    const values = vi.fn(() => ({ onConflictDoUpdate: update }));
    vi.doMock('../../server/db', () => ({
      db: { insert: () => ({ values }) }, schema: { memberPreferences: { userId: 'user_id' } },
    }));
    vi.doMock('../../server/utils/rateLimit', () => ({ rateLimit: vi.fn(), RATE_LIMITS: { mutation: {} } }));
    vi.stubGlobal('defineEventHandler', handler => handler);
    vi.stubGlobal('requireAuthSession', () => ({ user: { id: 'owner' } }));
    vi.stubGlobal('createError', (fields: object) => Object.assign(new Error(), fields));
    vi.stubGlobal('readBody', (body: unknown) => body);
    const { default: save } = await import('../../server/api/users/me/scene.put');
    for (const profileScene of sceneChoices) {
      await save({ profileScene, userId: 'different', privateProfile: false } as never);
      expect(values).toHaveBeenLastCalledWith({ userId: 'owner', profileScene });
      expect(update).toHaveBeenLastCalledWith({ target: 'user_id', set: { profileScene } });
    }
    await expect(save({ profileScene: 'unexpected' } as never)).rejects.toMatchObject({ statusCode: 400 });
    expect(values).toHaveBeenCalledTimes(sceneChoices.length);
  });

  it('stores the validated privacy map with the authenticated member preferences', async () => {
    const update = vi.fn();
    const values = vi.fn(() => ({ onConflictDoUpdate: update }));
    const profilePrivacy = {
      lastSeen: 'staff', stats: 'members', uploads: 'onlyMe',
      trophiesShowcase: 'members', bio: 'staff', forumStats: 'onlyMe',
    };
    const body = {
      privateProfile: true, profilePrivacy, bio: 'Bio', titleId: null, frameId: null,
    };
    vi.doMock('../../server/db', () => ({
      db: { insert: () => ({ values }) }, schema: { memberPreferences: { userId: 'user_id' } },
    }));
    vi.doMock('../../server/utils/schemas', () => ({
      validateBody: async (_event: unknown, schema: { parse: (data: unknown) => unknown }) => schema.parse(body),
    }));
    vi.doMock('../../server/utils/trophies', () => ({
      trophiesEnabled: async () => false, ownedTrophies: async () => [],
    }));
    vi.doMock('../../server/utils/slurFilter', () => ({ filterPublicText: async (text: string) => text }));
    vi.doMock('../../server/utils/rateLimit', () => ({ rateLimit: vi.fn(), RATE_LIMITS: { mutation: {} } }));
    vi.stubGlobal('defineEventHandler', handler => handler);
    vi.stubGlobal('requireAuthSession', () => ({ user: { id: 'owner' } }));
    vi.stubGlobal('createError', (fields: object) => Object.assign(new Error(), fields));

    const { default: save } = await import('../../server/api/users/me/profile.put');
    await save({} as never);

    expect(values).toHaveBeenCalledWith({
      userId: 'owner', privateProfile: true, profilePrivacy, bio: 'Bio',
    });
    expect(update).toHaveBeenCalledWith({
      target: 'user_id',
      set: { privateProfile: true, profilePrivacy, bio: 'Bio' },
    });
  });

  it('only accepts predefined role settings and bounded catalogue presets', () => {
    expect(adminRoleSchema.parse({ name: 'Contributor', isAdmin: true, isModerator: true })).toEqual({ name: 'Contributor' });
    const preset = { name: 'Films', query: { search: 'Movie', userId: 'other', isAdmin: true } };
    expect(catalogPresetsSchema.parse([preset])).toEqual([{ name: 'Films', query: { search: 'Movie' } }]);
    expect(catalogPresetsSchema.safeParse(Array(31).fill(preset)).success).toBe(false);
  });
});
