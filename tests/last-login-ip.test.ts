import { describe, it, expect } from 'vitest';
import { lastLoginIpToStore, storesLastLoginIp } from '../server/utils/lastLoginIp';

describe('STORE_LAST_LOGIN_IP', () => {
  it('stores the address unless told not to', () => {
    expect(storesLastLoginIp({})).toBe(true);
    expect(storesLastLoginIp({ STORE_LAST_LOGIN_IP: '' })).toBe(true);
    expect(storesLastLoginIp({ STORE_LAST_LOGIN_IP: 'true' })).toBe(true);
    // Anything but "false" keeps the default: a typo must not look like an opt-out
    expect(storesLastLoginIp({ STORE_LAST_LOGIN_IP: 'no' })).toBe(true);
  });

  it('accepts false in any case, with spaces around', () => {
    expect(storesLastLoginIp({ STORE_LAST_LOGIN_IP: 'false' })).toBe(false);
    expect(storesLastLoginIp({ STORE_LAST_LOGIN_IP: ' FALSE ' })).toBe(false);
  });

  it('writes null instead of the address when off', () => {
    expect(lastLoginIpToStore('203.0.113.7', {})).toBe('203.0.113.7');
    expect(lastLoginIpToStore('203.0.113.7', { STORE_LAST_LOGIN_IP: 'false' })).toBeNull();
    expect(lastLoginIpToStore(null, {})).toBeNull();
  });
});
