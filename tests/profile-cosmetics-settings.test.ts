import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultCosmeticVisibility } from '../shared/utils/cosmeticVisibility';

const mocks = vi.hoisted(() => ({ setSetting: vi.fn() }));
vi.mock('../server/utils/adminAuth', () => ({ requireAdminSession: async () => ({ user: { id: 'admin' } }) }));
vi.mock('../server/utils/adminLog', () => ({ describeFields: () => 'Updated settings', logAdminAction: vi.fn() }));
vi.mock('../server/utils/schemas', () => ({
  validateBody: (event: { body: unknown }, schema: { parse: (value: unknown) => unknown }) => schema.parse(event.body),
}));
vi.mock('../server/utils/settings', () => ({
  getBonusSettings: async () => ({ pointsPerUpload: 30 }),
  setSetting: mocks.setSetting,
  SETTINGS_KEYS: { BONUS_POINTS_PER_UPLOAD: 'points_per_upload', PROFILE_COSMETICS: 'profile_cosmetics' },
}));

describe('profile cosmetics settings boundary', () => {
  const visibility = { ...defaultCosmeticVisibility, name_color: false };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('ignores a stale profile visibility object submitted with Bonus earning rules', async () => {
    const { default: saveBonus } = await import('../server/api/admin/bonus/settings.put');
    const result = await saveBonus({ body: { pointsPerUpload: 30, profileCosmetics: visibility } } as never);
    expect(mocks.setSetting).toHaveBeenCalledExactlyOnceWith('points_per_upload', '30');
    expect(result).toEqual({ pointsPerUpload: 30 });
  });

  it('writes and confirms the policy through Appearance independently of Bonus rules', async () => {
    const { default: saveVisibility } = await import('../server/api/admin/appearance/profile-cosmetics.put');
    const result = await saveVisibility({ body: { ...visibility, pointsPerUpload: 99 } } as never);
    expect(mocks.setSetting).toHaveBeenCalledExactlyOnceWith('profile_cosmetics', JSON.stringify(visibility));
    expect(result).toEqual(visibility);
  });
});
