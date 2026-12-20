import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashIP, hashPeerId, shouldStoreLastLoginIp } from '../../server/utils/crypto';

describe('IP privacy helpers', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-19T23:30:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env = originalEnv;
  });

  describe('shouldStoreLastLoginIp', () => {
    it('defaults to true when unset or not "false"', () => {
      delete process.env.STORE_LAST_LOGIN_IP;
      expect(shouldStoreLastLoginIp()).toBe(true);

      process.env.STORE_LAST_LOGIN_IP = 'true';
      expect(shouldStoreLastLoginIp()).toBe(true);

      process.env.STORE_LAST_LOGIN_IP = '';
      expect(shouldStoreLastLoginIp()).toBe(true);
    });

    it('returns false when STORE_LAST_LOGIN_IP=false', () => {
      process.env.STORE_LAST_LOGIN_IP = 'false';
      expect(shouldStoreLastLoginIp()).toBe(false);
    });

    // A capital letter or a stray space in .env must not keep storage on
    it.each(['False', 'FALSE', ' false', 'false ', '\tfalse\r'])('reads %j as false', (value) => {
      expect(shouldStoreLastLoginIp({ STORE_LAST_LOGIN_IP: value })).toBe(false);
    });

    it.each(['0', 'no', 'off', 'falsy'])('keeps storing for %j, which is not "false"', (value) => {
      expect(shouldStoreLastLoginIp({ STORE_LAST_LOGIN_IP: value })).toBe(true);
    });
  });

  describe('hashIP (HMAC-SHA256)', () => {
    it('matches the Rust tracker test vectors', () => {
      process.env.IP_HASH_SECRET = 'secret-value';
      expect(hashIP('1.2.3.4')).toBe('a3a270d1356c9471');
      expect(hashIP('2001:db8::1')).toBe('327812ae81f6ab14');

      // Key longer than SHA-256 block size (64 bytes)
      process.env.IP_HASH_SECRET = 'a'.repeat(80);
      expect(hashIP('1.2.3.4')).toBe('1b492e7f04c97495');
    });

    it('changes across UTC day boundaries', () => {
      process.env.IP_HASH_SECRET = 'secret-value';
      const day1 = hashIP('1.2.3.4');

      vi.setSystemTime(new Date('2026-10-20T00:00:00Z'));
      const day2 = hashIP('1.2.3.4');

      expect(day2).not.toBe(day1);
    });

    it('separates peer-id hashes from IP hashes', () => {
      process.env.IP_HASH_SECRET = 'secret-value';
      expect(hashPeerId('1.2.3.4')).not.toBe(hashIP('1.2.3.4'));
      expect(hashPeerId('1.2.3.4')).toHaveLength(16);
    });
  });
});
