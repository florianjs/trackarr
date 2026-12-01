/**
 * Two-factor authentication: time-based one-time passwords (RFC 6238 with
 * HMAC-SHA1, 30 second steps, 6 digits: what every authenticator app speaks)
 * and single-use recovery codes.
 *
 * Pure: no database and no clock of its own (the caller passes the time), so
 * every rule here is unit tested (tests/security/totp.test.ts). Storing what
 * these functions decide is server/utils/twoFactor.ts.
 */

import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';

export const TOTP_PERIOD_SEC = 30;
export const TOTP_DIGITS = 6;
/** Steps accepted before and after the current one: clocks drift, people type slowly */
export const TOTP_WINDOW = 1;
/** 160 bits, the size of an HMAC-SHA1 output (what RFC 4226 recommends) */
const TOTP_SECRET_BYTES = 20;

export const RECOVERY_CODE_COUNT = 10;
/** Three groups of four: 60 bits, enough for a code stored as a plain SHA-256 */
const RECOVERY_CODE_LENGTH = 12;
// No 0/O and no 1/I: a code copied by hand cannot be misread
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_CODE_RE = new RegExp(`^\\d{${TOTP_DIGITS}}$`);

// ============================================================================
// Base32 (RFC 4648, no padding): the encoding authenticator apps expect
// ============================================================================

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    // Keep only the bits not written yet: the accumulator never overflows
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Spaces, dashes, padding and case are ignored. Null when it is not base32. */
export function base32Decode(text: string): Buffer | null {
  const clean = text.replace(/[\s=-]/g, '').toUpperCase();
  if (!clean) return null;
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  // A single character holds no full byte: an empty key is not a key
  return bytes.length > 0 ? Buffer.from(bytes) : null;
}

// ============================================================================
// Codes
// ============================================================================

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(TOTP_SECRET_BYTES));
}

/** Number of the 30 second step a moment falls in */
export function totpStep(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SEC);
}

function hotp(key: Buffer, counter: number, digits: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', key).update(message).digest();
  // Dynamic truncation (RFC 4226 section 5.3)
  const offset = mac[mac.length - 1]! & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/** The code an authenticator shows during `step`. Null when the secret is not base32. */
export function totpCode(secret: string, step: number, digits: number = TOTP_DIGITS): string | null {
  const key = base32Decode(secret);
  return key && step >= 0 ? hotp(key, step, digits) : null;
}

/**
 * Check a code against the current step and its neighbours. Returns the step
 * it belongs to, or null.
 *
 * A step is accepted only when greater than `lastStep`, the last one this
 * account used: a code read over a shoulder or replayed from a recording
 * cannot be used a second time, even inside its 30 seconds. The caller stores
 * the returned step as the new `lastStep`.
 */
export function verifyTotp(secret: string, code: string, nowMs: number, lastStep: number = 0): number | null {
  const given = code.replace(/\s+/g, '');
  if (!TOTP_CODE_RE.test(given)) return null;
  const key = base32Decode(secret);
  if (!key) return null;

  const current = totpStep(nowMs);
  const givenBytes = Buffer.from(given);
  let matched: number | null = null;
  // Every step is computed and compared: the time taken says nothing about
  // which one matched, or how many digits were right
  for (let step = current - TOTP_WINDOW; step <= current + TOTP_WINDOW; step++) {
    if (step < 0) continue;
    const same = timingSafeEqual(Buffer.from(hotp(key, step, TOTP_DIGITS)), givenBytes);
    if (same && step > lastStep && matched === null) matched = step;
  }
  return matched;
}

/**
 * Link an authenticator app opens to add the account (Key URI format). The
 * label is "issuer:account": neither part may hold a colon.
 */
export function otpauthUri(issuer: string, account: string, secret: string): string {
  const clean = (text: string) => text.replace(/:/g, ' ').replace(/\s+/g, ' ').trim();
  const site = clean(issuer) || 'Trackarr';
  const label = `${encodeURIComponent(site)}:${encodeURIComponent(clean(account))}`;
  const params = [
    `secret=${secret}`,
    `issuer=${encodeURIComponent(site)}`,
    'algorithm=SHA1',
    `digits=${TOTP_DIGITS}`,
    `period=${TOTP_PERIOD_SEC}`,
  ];
  return `otpauth://totp/${label}?${params.join('&')}`;
}

// ============================================================================
// Recovery codes: the way back in when the authenticator is lost
// ============================================================================

/** Codes as shown to the member, once: XXXX-XXXX-XXXX */
export function generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    const chars = Array.from(
      { length: RECOVERY_CODE_LENGTH },
      () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]
    ).join('');
    return chars.match(/.{4}/g)!.join('-');
  });
}

/** What is hashed: typed with or without dashes, spaces, in any case */
export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

/** Only this is stored: a leaked database does not hand out working codes */
export function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');
}

/**
 * Use a recovery code: the hash that matched and the list without it, or null
 * when the code is not in the list (wrong, or already used).
 */
export function consumeRecoveryCode(
  hashes: readonly string[],
  code: string
): { hash: string; remaining: string[] } | null {
  if (normalizeRecoveryCode(code).length !== RECOVERY_CODE_LENGTH) return null;
  const candidate = Buffer.from(hashRecoveryCode(code));
  let index = -1;
  // Constant time, and no early exit: every stored hash is compared
  hashes.forEach((hash, i) => {
    const stored = Buffer.from(hash);
    if (stored.length === candidate.length && timingSafeEqual(stored, candidate) && index === -1) {
      index = i;
    }
  });
  if (index === -1) return null;
  return { hash: hashes[index]!, remaining: hashes.filter((_, i) => i !== index) };
}

// ============================================================================
// The rule: what a proven password still owes
// ============================================================================

/** The two-factor columns of a users row */
export interface SecondFactorAccount {
  totpEnabled: boolean;
  totpSecret: string | null;
  totpLastStep: number;
  totpRecoveryCodes: string[];
}

export type SecondFactorResult =
  /** Two-factor is off for this account: the password is enough */
  | { outcome: 'not_required' }
  /** On, and no code was sent: ask for one (not a failed attempt) */
  | { outcome: 'code_required' }
  /** Wrong, expired, already used: a failed attempt */
  | { outcome: 'invalid' }
  /** Code of the authenticator: `step` must be stored as the last one used */
  | { outcome: 'totp'; step: number }
  /** Recovery code: `hash` must be removed from the stored list */
  | { outcome: 'recovery'; hash: string; remaining: string[] };

/**
 * Decide what the second step of a login answers, once the password is
 * proven. Also used when a signed-in member proves they still hold their
 * authenticator (turning two-factor off, new recovery codes).
 *
 * A secret that was generated but never confirmed (`totpEnabled` false) does
 * not count: the account still signs in with its password alone.
 */
export function checkSecondFactor(
  account: SecondFactorAccount,
  code: string | null | undefined,
  nowMs: number,
  options: { allowRecovery?: boolean } = {}
): SecondFactorResult {
  if (!account.totpEnabled) return { outcome: 'not_required' };

  const given = (code ?? '').trim();
  if (!given) return { outcome: 'code_required' };

  // Six digits can only be a code of the authenticator: recovery codes are longer
  if (TOTP_CODE_RE.test(given.replace(/\s+/g, ''))) {
    const step = account.totpSecret
      ? verifyTotp(account.totpSecret, given, nowMs, account.totpLastStep)
      : null;
    return step === null ? { outcome: 'invalid' } : { outcome: 'totp', step };
  }

  if (options.allowRecovery === false) return { outcome: 'invalid' };
  const used = consumeRecoveryCode(account.totpRecoveryCodes, given);
  return used ? { outcome: 'recovery', ...used } : { outcome: 'invalid' };
}
