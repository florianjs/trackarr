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

  it('only accepts predefined role settings and bounded catalogue presets', () => {
    expect(adminRoleSchema.parse({ name: 'Contributor', isAdmin: true, isModerator: true })).toEqual({ name: 'Contributor' });
    const preset = { name: 'Films', query: { search: 'Movie', userId: 'other', isAdmin: true } };
    expect(catalogPresetsSchema.parse([preset])).toEqual([{ name: 'Films', query: { search: 'Movie' } }]);
    expect(catalogPresetsSchema.safeParse(Array(31).fill(preset)).success).toBe(false);
  });
});
