export const profilePrivacySections = [
  'lastSeen',
  'stats',
  'uploads',
  'trophiesShowcase',
  'bio',
  'forumStats',
] as const;

export type ProfilePrivacySection = typeof profilePrivacySections[number];
export type ProfilePrivacyLevel = 'members' | 'staff' | 'onlyMe';
export type ProfilePrivacy = Record<ProfilePrivacySection, ProfilePrivacyLevel>;
export type PartialProfilePrivacy = Partial<ProfilePrivacy>;

export function normalizeProfilePrivacy(settings?: PartialProfilePrivacy | null): ProfilePrivacy {
  return {
    lastSeen: settings?.lastSeen ?? 'members',
    stats: settings?.stats ?? 'members',
    uploads: settings?.uploads ?? 'members',
    trophiesShowcase: settings?.trophiesShowcase ?? 'members',
    bio: settings?.bio ?? 'members',
    forumStats: settings?.forumStats ?? 'members',
  };
}
