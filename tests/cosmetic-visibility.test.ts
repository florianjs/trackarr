import { describe, expect, it } from 'vitest';
import {
  defaultCosmeticVisibility,
  parseCosmeticVisibility,
  visibleCosmeticTypes,
  visibleOutfit,
} from '../shared/utils/cosmeticVisibility';

describe('profile cosmetic visibility', () => {
  it('keeps every existing cosmetic visible without a stored setting', () => {
    expect(parseCosmeticVisibility(null)).toEqual(defaultCosmeticVisibility);
    expect(parseCosmeticVisibility({ avatar_frame: false })).toEqual({
      avatar_frame: false,
      profile_banner: true,
      name_color: true,
      profile_scenes: true,
    });
  });

  it('removes only disabled effects from public outfits', () => {
    const visibility = parseCosmeticVisibility({
      avatar_frame: false,
      profile_banner: true,
      name_color: false,
      profile_scenes: false,
    });
    expect(visibleCosmeticTypes(visibility)).toEqual(['profile_banner']);
    expect(visibleOutfit({ avatar_frame: 4, profile_banner: 2, name_color: 7 }, visibility))
      .toEqual({ profile_banner: 2 });
  });

  it('ignores malformed and unknown setting values', () => {
    expect(parseCosmeticVisibility('no')).toEqual(defaultCosmeticVisibility);
    expect(parseCosmeticVisibility({ avatar_frame: 'false', unknown: false }))
      .toEqual(defaultCosmeticVisibility);
  });
});
