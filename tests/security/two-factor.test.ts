import { describe, it, expect } from 'vitest';
import {
  TWO_FACTOR_SETUP_REQUIRED,
  groupInFours,
  isTwoFactorSetupRequired,
  loginTwoFactorState,
  staffNeedsTwoFactor,
} from '../../shared/utils/twoFactor';

const member = { isAdmin: false, isModerator: false };
const moderator = { isAdmin: false, isModerator: true };
const admin = { isAdmin: true, isModerator: false };

describe('staff two-factor requirement', () => {
  it('closes the staff tools to staff without two-factor, when required', () => {
    expect(staffNeedsTwoFactor(moderator, false, true)).toBe(true);
    expect(staffNeedsTwoFactor(admin, false, true)).toBe(true);
  });

  it('lets staff through once two-factor is on', () => {
    expect(staffNeedsTwoFactor(moderator, true, true)).toBe(false);
    expect(staffNeedsTwoFactor(admin, true, true)).toBe(false);
  });

  it('asks nothing while the requirement is off (the default)', () => {
    expect(staffNeedsTwoFactor(moderator, false, false)).toBe(false);
    expect(staffNeedsTwoFactor(admin, false, false)).toBe(false);
  });

  it('never concerns members', () => {
    expect(staffNeedsTwoFactor(member, false, true)).toBe(false);
    expect(staffNeedsTwoFactor(member, true, true)).toBe(false);
  });
});

describe('answers the pages recognise', () => {
  // What $fetch throws: the JSON body of the h3 error under `data`
  const fetchError = (statusCode: number, data?: Record<string, unknown>) => ({
    statusCode,
    data: { statusCode, message: 'x', data },
  });

  it('reads the two-factor state of a login answer', () => {
    expect(loginTwoFactorState(fetchError(401, { twoFactor: 'required' }))).toBe('required');
    expect(loginTwoFactorState(fetchError(401, { twoFactor: 'invalid' }))).toBe('invalid');
  });

  it('takes any other login failure for what it is', () => {
    expect(loginTwoFactorState(fetchError(401))).toBeNull(); // wrong password
    expect(loginTwoFactorState(fetchError(401, { twoFactor: 'other' }))).toBeNull();
    expect(loginTwoFactorState(fetchError(429))).toBeNull();
    expect(loginTwoFactorState(new Error('network'))).toBeNull();
    expect(loginTwoFactorState(null)).toBeNull();
    expect(loginTwoFactorState(undefined)).toBeNull();
  });

  it('recognises the refusal of a staff tool', () => {
    expect(isTwoFactorSetupRequired(fetchError(403, { code: TWO_FACTOR_SETUP_REQUIRED }))).toBe(true);
    expect(isTwoFactorSetupRequired(fetchError(403))).toBe(false); // plain "admin access required"
    expect(isTwoFactorSetupRequired(fetchError(403, { code: 'other' }))).toBe(false);
    expect(isTwoFactorSetupRequired(null)).toBe(false);
  });
});

describe('secret shown for copying by hand', () => {
  it('groups in fours', () => {
    expect(groupInFours('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')).toBe('GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ');
    expect(groupInFours('ABCDEFG')).toBe('ABCD EFG');
    expect(groupInFours('ABCD')).toBe('ABCD');
    expect(groupInFours('AB CD EF')).toBe('ABCD EF');
    expect(groupInFours('')).toBe('');
  });
});
