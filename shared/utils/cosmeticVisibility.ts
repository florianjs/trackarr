import { cosmeticTypes, type CosmeticType, type Outfit } from './cosmetics';

/**
 * Cosmetics are kept in members' inventories even when a site chooses not to
 * display one of their kinds.  Keeping the flags here makes that choice safe
 * to share between the API and the member UI.
 */
export const cosmeticVisibilityKeys = [...cosmeticTypes, 'profile_scenes'] as const;
export type CosmeticVisibilityKey = typeof cosmeticVisibilityKeys[number];
export type CosmeticVisibility = Record<CosmeticVisibilityKey, boolean>;

export const defaultCosmeticVisibility: CosmeticVisibility = {
  avatar_frame: true,
  profile_banner: true,
  name_color: true,
  profile_scenes: true,
};

export function parseCosmeticVisibility(value: unknown): CosmeticVisibility {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...defaultCosmeticVisibility };
  const source = value as Record<string, unknown>;
  return Object.fromEntries(cosmeticVisibilityKeys.map(key => [key,
    typeof source[key] === 'boolean' ? source[key] : defaultCosmeticVisibility[key],
  ])) as CosmeticVisibility;
}

export function visibleCosmeticTypes(visibility: CosmeticVisibility): CosmeticType[] {
  return cosmeticTypes.filter(type => visibility[type]);
}

export function visibleOutfit(outfit: Outfit, visibility: CosmeticVisibility): Outfit {
  return Object.fromEntries(Object.entries(outfit).filter(([type]) =>
    type in visibility && visibility[type as CosmeticVisibilityKey],
  )) as Outfit;
}
