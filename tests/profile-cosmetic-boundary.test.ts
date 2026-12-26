import { afterEach, describe, expect, it, vi } from 'vitest';
import { visibleOutfit } from '../shared/utils/cosmeticVisibility';

const { rows, setting } = vi.hoisted(() => ({
  rows: vi.fn(),
  setting: vi.fn(),
}));

vi.mock('../server/db', () => ({
  db: { select: () => ({ from: () => ({ where: rows }) }) },
  schema: { memberCosmetics: { userId: 'member_cosmetics.user_id', equipped: 'member_cosmetics.equipped' } },
}));
vi.mock('drizzle-orm', async importOriginal => ({
  ...await importOriginal(),
  and: vi.fn(),
  eq: vi.fn(),
  inArray: vi.fn(),
}));
vi.mock('../server/utils/settings', () => ({
  getSetting: setting,
  SETTINGS_KEYS: { PROFILE_COSMETICS: 'profile_cosmetics' },
}));

describe('profile cosmetic boundary', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('keeps shared discussion outfits complete and filters only the profile result', async () => {
    rows.mockResolvedValue([
      { userId: 'member', type: 'avatar_frame', variant: 4 },
      { userId: 'member', type: 'profile_banner', variant: 2 },
      { userId: 'member', type: 'name_color', variant: 7 },
    ]);
    setting.mockResolvedValue(JSON.stringify({
      avatar_frame: false, profile_banner: true, name_color: false, profile_scenes: true,
    }));

    const { equippedStyles, profileCosmetics } = await import('../server/utils/cosmetics');
    const shared = (await equippedStyles(['member'])).get('member') ?? {};

    expect(shared).toEqual({ avatar_frame: 4, profile_banner: 2, name_color: 7 });
    expect(visibleOutfit(shared, await profileCosmetics())).toEqual({ profile_banner: 2 });
  });
});
