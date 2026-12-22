/**
 * Warrant canary: a dated public statement that the site received no secret
 * order (search, seizure, request for member data, gag order). It is only
 * worth something while it is renewed: past its validity it counts as gone,
 * and its absence is the message. A site may be forbidden to say that it was
 * served; nobody can force it to keep publishing that it was not.
 */

export const CANARY_SETTING = 'warrant_canary';
export const CANARY_MAX_STATEMENT = 8000;
export const CANARY_MIN_DAYS = 1;
export const CANARY_MAX_DAYS = 366;
export const CANARY_DEFAULT_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface WarrantCanary {
  /** Plain text, shown as written (may be a PGP clearsigned block) */
  statement: string;
  /** ISO date of the last publication or renewal */
  publishedAt: string;
  /** Days the statement stands without a renewal */
  validDays: number;
}

/** `none`: never published, removed, or stopped by panic mode */
export type CanaryStatus = 'none' | 'valid' | 'expired';

/** Whole number of days within the accepted range, or null */
export function parseValidDays(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  return value >= CANARY_MIN_DAYS && value <= CANARY_MAX_DAYS ? value : null;
}

/** Read the stored JSON; anything malformed counts as no canary */
export function parseCanary(raw: string | null | undefined): WarrantCanary | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;

  const { statement, publishedAt, validDays } = value as Record<string, unknown>;
  if (typeof statement !== 'string' || !statement.trim()) return null;
  if (statement.length > CANARY_MAX_STATEMENT) return null;
  if (typeof publishedAt !== 'string' || Number.isNaN(Date.parse(publishedAt))) return null;
  const days = parseValidDays(validDays);
  if (days === null) return null;

  return { statement, publishedAt, validDays: days };
}

/** When the statement stops standing if nobody renews it */
export function canaryExpiresAt(canary: WarrantCanary): Date {
  return new Date(Date.parse(canary.publishedAt) + canary.validDays * DAY_MS);
}

export function canaryStatus(canary: WarrantCanary | null, now: Date = new Date()): CanaryStatus {
  if (!canary) return 'none';
  return now.getTime() < canaryExpiresAt(canary).getTime() ? 'valid' : 'expired';
}

/** Whole days left before expiry (0 once expired) */
export function canaryDaysLeft(canary: WarrantCanary, now: Date = new Date()): number {
  const left = canaryExpiresAt(canary).getTime() - now.getTime();
  return left <= 0 ? 0 : Math.ceil(left / DAY_MS);
}

/**
 * The yellow canary of the footer: shown only while `validUntil` (ISO) is in
 * the future. Expired, removed or never published all look the same: no bird.
 */
export function isCanaryAlive(validUntil: string | null | undefined, now: Date = new Date()): boolean {
  if (!validUntil) return false;
  const until = Date.parse(validUntil);
  return !Number.isNaN(until) && now.getTime() < until;
}
