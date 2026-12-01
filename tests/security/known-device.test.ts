import { describe, it, expect } from 'vitest';
import { isKnownDevice, knownDeviceToken } from '../../server/utils/knownDevice';

const SECRET = 'a'.repeat(64);

describe('known device token', () => {
  it('is accepted for the account it was issued for', () => {
    const token = knownDeviceToken('Alice', SECRET);
    expect(isKnownDevice(token, 'Alice', SECRET)).toBe(true);
    // Usernames are matched without case, like the failure counters
    expect(isKnownDevice(token, ' alice ', SECRET)).toBe(true);
  });

  it('is refused for another account or under another secret', () => {
    const token = knownDeviceToken('alice', SECRET);
    expect(isKnownDevice(token, 'bob', SECRET)).toBe(false);
    expect(isKnownDevice(token, 'alice', 'b'.repeat(64))).toBe(false);
  });

  it('is refused when missing, altered or when there is no secret', () => {
    const token = knownDeviceToken('alice', SECRET);
    expect(isKnownDevice(undefined, 'alice', SECRET)).toBe(false);
    expect(isKnownDevice('', 'alice', SECRET)).toBe(false);
    expect(isKnownDevice(`${token.slice(0, -1)}_`, 'alice', SECRET)).toBe(false);
    expect(isKnownDevice(token + 'x', 'alice', SECRET)).toBe(false);
    expect(isKnownDevice(knownDeviceToken('alice', ''), 'alice', '')).toBe(false);
    expect(isKnownDevice(token, 'alice', undefined)).toBe(false);
  });
});
