/**
 * Known devices: a browser that signed in to an account once keeps a token
 * for it. When an account is under a guessing attack from many addresses,
 * password logins are paused for everyone except those browsers, so the
 * attacker cannot lock the member (or the admin) out of their own account.
 *
 * The token proves nothing by itself: it only lifts that pause. It is an
 * HMAC of the username under the session secret, so it cannot be made up
 * and needs no storage.
 */

import { createHmac, timingSafeEqual } from 'crypto';

export const KNOWN_DEVICE_COOKIE = 'trackarr-device';
/** One year: the point is to outlive sessions */
export const KNOWN_DEVICE_MAX_AGE = 60 * 60 * 24 * 365;

export function knownDeviceToken(username: string, secret: string): string {
  return createHmac('sha256', `known-device:${secret}`)
    .update(username.trim().toLowerCase())
    .digest('base64url');
}

export function isKnownDevice(
  token: string | undefined,
  username: string,
  secret: string | undefined
): boolean {
  // Without a secret every token could be forged: nobody is "known"
  if (!token || !secret) return false;
  const expected = Buffer.from(knownDeviceToken(username, secret));
  const given = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
