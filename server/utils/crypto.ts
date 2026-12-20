import { createHmac, randomBytes } from 'crypto';
import { readOptionalSecret } from './secrets';

/**
 * IP Hashing Utilities
 * IPs are hashed with HMAC-SHA256 keyed by IP_HASH_SECRET and scoped to the
 * current UTC date so hashes cannot be correlated across days.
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

function getDailyDate(): string {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
}

/**
 * Whether to persist the client IP address in `users.last_ip` on registration
 * and login. Enabled by default; set `STORE_LAST_LOGIN_IP=false` to disable
 * (which also disables the multi-account guard and "ban user and last IP").
 * Case and surrounding spaces do not matter: `False` or ` false ` in a `.env`
 * must not leave storage on without a sign of it.
 */
export function shouldStoreLastLoginIp(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.STORE_LAST_LOGIN_IP?.trim().toLowerCase() !== 'false';
}

/**
 * Hash an IP address for storage
 * Uses HMAC-SHA256 keyed with IP_HASH_SECRET over "<YYYY-MM-DD>:<ip>"
 * Result is a 16-char hex string (truncated for storage efficiency)
 */
export function hashIP(ip: string): string {
  const hash = createHmac('sha256', getIpHashSecret())
    .update(`${getDailyDate()}:${ip}`)
    .digest('hex');

  // Return first 16 chars - enough for uniqueness within daily context
  return hash.slice(0, 16);
}

/**
 * Hash a peer ID for anonymization
 * Peer IDs are client-generated and could contain identifying info
 */
export function hashPeerId(peerId: string): string {
  const hash = createHmac('sha256', getIpHashSecret())
    .update(`${getDailyDate()}:peer:${peerId}`)
    .digest('hex');

  return hash.slice(0, 16);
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
