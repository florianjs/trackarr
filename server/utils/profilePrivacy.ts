import type { PartialProfilePrivacy, ProfilePrivacySection } from '../../shared/utils/profilePrivacy';

type PrivacySettings = {
  privateProfile?: boolean | null;
  profilePrivacy?: PartialProfilePrivacy | null;
};

export function canViewProfileSection(
  settings: PrivacySettings | undefined,
  section: ProfilePrivacySection,
  isOwner: boolean,
  isStaff: boolean,
) {
  if (isOwner || isStaff) return true;
  if (settings?.privateProfile) return false;
  const visibility = settings?.profilePrivacy?.[section] ?? 'members';
  return visibility === 'members';
}
