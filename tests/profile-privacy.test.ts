import { describe, expect, it } from 'vitest';
import { normalizeProfilePrivacy, profilePrivacySections } from '../shared/utils/profilePrivacy';
import { canViewProfileSection } from '../server/utils/profilePrivacy';

describe('profile privacy', () => {
  it('defaults every section to member visibility for existing profiles', () => {
    expect(normalizeProfilePrivacy()).toEqual(Object.fromEntries(
      profilePrivacySections.map(section => [section, 'members']),
    ));
  });

  it('limits each section to the selected audience for other members', () => {
    for (const section of profilePrivacySections) {
      expect(canViewProfileSection({ profilePrivacy: { [section]: 'members' } }, section, false, false)).toBe(true);
      expect(canViewProfileSection({ profilePrivacy: { [section]: 'staff' } }, section, false, false)).toBe(false);
      expect(canViewProfileSection({ profilePrivacy: { [section]: 'onlyMe' } }, section, false, false)).toBe(false);
    }
  });

  it('keeps the complete-profile switch authoritative for members', () => {
    expect(canViewProfileSection({
      privateProfile: true,
      profilePrivacy: normalizeProfilePrivacy(),
    }, 'bio', false, false)).toBe(false);
  });

  it('always allows owners and staff, including when complete hiding is enabled', () => {
    const settings = { privateProfile: true, profilePrivacy: normalizeProfilePrivacy() };
    expect(canViewProfileSection(settings, 'bio', true, false)).toBe(true);
    expect(canViewProfileSection(settings, 'bio', false, true)).toBe(true);
  });
});
