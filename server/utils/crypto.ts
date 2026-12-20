import { createHmac, randomBytes } from 'crypto';
import { readOptionalSecret } from './secrets';

/**
 * IP Hashing Utilities
 * IPs are hashed with HMAC-SHA256 under IP_HASH_SECRET, with the date in the
 * message: a hash cannot be matched from one day to the next, while it still
 * identifies an address within the day (alerts, peer statistics)
 */

// Generate a daily salt based on date
// This allows peer matching within a day but prevents long-term IP tracking
// Known placeholder shipped in old .env.example files: IPv4 hashes made with a
// public secret can be reversed by brute force in seconds.
const PLACEHOLDER_IP_HASH_SECRET = 'trackarr-default-secret-change-me';
let devIpHashSecret: string | null = null;

function getIpHashSecret(): string {
  const secret = readOptionalSecret('IP_HASH_SECRET');

  if (process.env.NODE_ENV === 'production') {
    if (!secret || secret === PLACEHOLDER_IP_HASH_SECRET || secret.length < 32) {
      throw new Error(
        'IP_HASH_SECRET must be set to a random value of at least 32 characters'
      );
    }
    return secret;
  }

  if (secret) return secret;

  // Development without a secret: random per process, never a shared default
  if (!devIpHashSecret) {
    devIpHashSecret = randomBytes(32).toString('hex');
    console.warn('[Security] IP_HASH_SECRET not set, using a random dev secret');
  }
  return devIpHashSecret;
}

/** HMAC-SHA256(IP_HASH_SECRET, "<YYYY-MM-DD>:<value>"), first 16 hex chars */
function dailyHash(value: string, now: Date): string {
  const date = now.toISOString().slice(0, 10);
  return createHmac('sha256', getIpHashSecret()).update(`${date}:${value}`).digest('hex').slice(0, 16);
}

/**
 * Hash an IP address for storage: keyed, and different every day (UTC).
 * 16 hex chars are enough to tell addresses apart within a day.
 * Same output as `hash_ip` in tracker/src/crypto.rs.
 */
export function hashIP(ip: string, now: Date = new Date()): string {
  return dailyHash(ip, now);
}

/**
 * Hash a peer ID for anonymization
 * Peer IDs are client-generated and could contain identifying info
 */
export function hashPeerId(peerId: string, now: Date = new Date()): string {
  return dailyHash(`peer:${peerId}`, now);
}

/**
 * Generate a secure random token
 */
export function generateToken(length: number = 32): string {
  return randomBytes(length).toString('hex');
}

/**
 * Constant-time string comparison to prevent timing attacks
 */
export function secureCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false;

  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

/**
 * Value stored for login challenges issued to unknown usernames.
 * Not a valid user id, so login fails like a wrong password.
 */
export const FAKE_CHALLENGE_MARKER = 'fake';
