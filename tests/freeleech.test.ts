import { describe, it, expect } from 'vitest';
import { resolvePurchase } from '../server/utils/bonus';
import { DEFAULT_TOKEN_HOURS, MAX_TOKEN_HOURS, parseTokenHours, tokenRunning } from '../shared/utils/freeleechTokens';
import { isFreeleechActive } from '../shared/utils/freeleech';

const now = new Date('2026-10-08T12:00:00Z');

describe('isFreeleechActive', () => {
  it('is off when disabled, whatever the end date', () => {
    expect(isFreeleechActive({ enabled: false, until: null }, now)).toBe(false);
    expect(isFreeleechActive({ enabled: false, until: '2099-01-01T00:00:00Z' }, now)).toBe(false);
  });

  it('runs without end date', () => {
    expect(isFreeleechActive({ enabled: true, until: null }, now)).toBe(true);
  });

  it('stops at the end date', () => {
    expect(isFreeleechActive({ enabled: true, until: '2026-10-08T13:00:00Z' }, now)).toBe(true);
    expect(isFreeleechActive({ enabled: true, until: '2026-10-08T12:00:00Z' }, now)).toBe(false);
    expect(isFreeleechActive({ enabled: true, until: '2026-10-07T00:00:00Z' }, now)).toBe(false);
  });

  it('treats an invalid end date as ended', () => {
    expect(isFreeleechActive({ enabled: true, until: 'not a date' }, now)).toBe(false);
  });
});

describe('freeleech tokens', () => {
  it('falls back to a week when the duration is missing or invalid', () => {
    expect(parseTokenHours('48')).toBe(48);
    for (const value of [null, '', '0', '-5', '1.5', 'abc', String(MAX_TOKEN_HOURS + 1)]) {
      expect(parseTokenHours(value)).toBe(DEFAULT_TOKEN_HOURS);
    }
  });

  it('runs until its end date, excluded', () => {
    expect(tokenRunning(1000, 999)).toBe(true);
    expect(tokenRunning(1000, 1000)).toBe(false);
    expect(tokenRunning(null, 0)).toBe(false);
  });

  it('sells tokens in the shop', () => {
    const target = { canUseGifAvatar: false };
    expect(resolvePurchase({ type: 'freeleech_token', value: 3, isActive: true }, target))
      .toEqual({ ok: true, effect: { kind: 'freeleech_token', count: 3 } });
    expect(resolvePurchase({ type: 'freeleech_token', value: 0, isActive: true }, target).ok).toBe(false);
  });
});
