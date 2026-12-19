import { describe, it, expect } from 'vitest';
import {
  CANARY_MAX_DAYS,
  CANARY_MAX_STATEMENT,
  canaryDaysLeft,
  canaryExpiresAt,
  canaryStatus,
  isCanaryAlive,
  parseCanary,
  parseValidDays,
  type WarrantCanary,
} from '../shared/utils/canary';

const canary: WarrantCanary = {
  statement: 'As of today, we have received no order of any kind.',
  publishedAt: '2026-12-01T10:00:00.000Z',
  validDays: 30,
};

describe('parseCanary', () => {
  it('reads a stored canary', () => {
    expect(parseCanary(JSON.stringify(canary))).toEqual(canary);
  });

  it('counts a missing or broken value as no canary', () => {
    expect(parseCanary(null)).toBeNull();
    expect(parseCanary('')).toBeNull();
    expect(parseCanary('{not json')).toBeNull();
    expect(parseCanary('"text"')).toBeNull();
    expect(parseCanary('null')).toBeNull();
  });

  it('refuses an empty or oversized statement', () => {
    expect(parseCanary(JSON.stringify({ ...canary, statement: '   ' }))).toBeNull();
    expect(
      parseCanary(JSON.stringify({ ...canary, statement: 'a'.repeat(CANARY_MAX_STATEMENT + 1) }))
    ).toBeNull();
  });

  it('refuses a bad date or validity', () => {
    expect(parseCanary(JSON.stringify({ ...canary, publishedAt: 'yesterday' }))).toBeNull();
    expect(parseCanary(JSON.stringify({ ...canary, validDays: 0 }))).toBeNull();
    expect(parseCanary(JSON.stringify({ ...canary, validDays: 2.5 }))).toBeNull();
    expect(parseCanary(JSON.stringify({ ...canary, validDays: '30' }))).toBeNull();
    expect(parseCanary(JSON.stringify({ ...canary, validDays: CANARY_MAX_DAYS + 1 }))).toBeNull();
  });

  it('keeps a signed block as written', () => {
    const signed = '-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA512\n\n  Nothing received.\n-----BEGIN PGP SIGNATURE-----\n\nabc=\n-----END PGP SIGNATURE-----\n';
    expect(parseCanary(JSON.stringify({ ...canary, statement: signed }))?.statement).toBe(signed);
  });
});

describe('parseValidDays', () => {
  it('accepts whole days in range only', () => {
    expect(parseValidDays(1)).toBe(1);
    expect(parseValidDays(CANARY_MAX_DAYS)).toBe(CANARY_MAX_DAYS);
    expect(parseValidDays(0)).toBeNull();
    expect(parseValidDays(-3)).toBeNull();
    expect(parseValidDays(1.5)).toBeNull();
    expect(parseValidDays(Number.NaN)).toBeNull();
    expect(parseValidDays('7')).toBeNull();
  });
});

describe('canary status', () => {
  it('expires validDays after the publication', () => {
    expect(canaryExpiresAt(canary).toISOString()).toBe('2026-12-31T10:00:00.000Z');
  });

  it('is valid until the last millisecond, expired from then on', () => {
    expect(canaryStatus(canary, new Date('2026-12-01T10:00:00.000Z'))).toBe('valid');
    expect(canaryStatus(canary, new Date('2026-12-31T09:59:59.999Z'))).toBe('valid');
    expect(canaryStatus(canary, new Date('2026-12-31T10:00:00.000Z'))).toBe('expired');
    expect(canaryStatus(canary, new Date('2027-06-01T00:00:00.000Z'))).toBe('expired');
  });

  it('has no status without a canary', () => {
    expect(canaryStatus(null)).toBe('none');
  });

  it('counts the days left, rounded up', () => {
    expect(canaryDaysLeft(canary, new Date('2026-12-01T10:00:00.000Z'))).toBe(30);
    expect(canaryDaysLeft(canary, new Date('2026-12-30T10:00:00.001Z'))).toBe(1);
    expect(canaryDaysLeft(canary, new Date('2026-12-31T10:00:00.000Z'))).toBe(0);
    expect(canaryDaysLeft(canary, new Date('2027-01-15T00:00:00.000Z'))).toBe(0);
  });
});

describe('yellow canary of the footer', () => {
  const now = new Date('2026-12-19T12:00:00.000Z');

  it('lives while the statement stands', () => {
    expect(isCanaryAlive('2026-12-31T10:00:00.000Z', now)).toBe(true);
  });

  it('is gone once expired, removed or never published', () => {
    expect(isCanaryAlive('2026-12-19T12:00:00.000Z', now)).toBe(false);
    expect(isCanaryAlive('2026-12-01T00:00:00.000Z', now)).toBe(false);
    expect(isCanaryAlive(null, now)).toBe(false);
    expect(isCanaryAlive(undefined, now)).toBe(false);
    expect(isCanaryAlive('not a date', now)).toBe(false);
  });
});
