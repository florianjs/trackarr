/**
 * Advanced Rate Limiting & DDoS Protection
 * Uses Redis for distributed rate limiting across instances
 * Implements sliding window, IP blacklisting, and progressive penalties
 */

import { redis } from '../redis/client';
import { delegatedMembers } from './delegatedRequest';
import { SecurityAlertType, sendSecurityAlert } from './alerts';
import {
  getClientIPOptions,
  rateLimitSubject,
  resolveClientIP,
} from './clientIp';

// ============================================================================
// Types & Configuration
// ============================================================================

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

interface BlacklistEntry {
  reason: string;
  expiresAt: number;
  violations: number;
}

// In-memory fallback when Redis is unavailable
const memoryStore = new Map<string, RateLimitEntry>();
const memoryBlacklist = new Map<string, BlacklistEntry>();

// Cleanup stale entries every 5 minutes
setInterval(
  () => {
    const now = Date.now();
    for (const [key, entry] of memoryStore.entries()) {
      if (entry.resetAt < now) {
        memoryStore.delete(key);
      }
    }
    for (const [key, entry] of memoryBlacklist.entries()) {
      if (entry.expiresAt < now) {
        memoryBlacklist.delete(key);
      }
    }
    for (const [key, entry] of memoryOffences.entries()) {
      if (entry.resetAt < now) {
        memoryOffences.delete(key);
      }
    }
  },
  5 * 60 * 1000
);

export interface RateLimitOptions {
  /** Time window in seconds */
  windowSec: number;
  /** Max requests per window */
  maxRequests: number;
  /** Key prefix for different rate limit contexts */
  prefix?: string;
  /** Use Redis for distributed limiting (default: true) */
  useRedis?: boolean;
  /** Enable progressive penalties (default: false) */
  progressive?: boolean;
}

// ============================================================================
// IP Utilities
// ============================================================================

/**
 * Extract client IP, honouring proxy headers only from trusted proxies
 */
export function getClientIP(event: any): string {
  const delegated = delegatedMembers.get(event);
  if (delegated) return delegated.ip;
  return resolveClientIP(
    {
      remoteAddress: event.node?.req?.socket?.remoteAddress,
      headers: event.node?.req?.headers ?? {},
    },
    getClientIPOptions()
  );
}

/**
 * False for in-process calls (Nitro's local fetch, used by $fetch during
 * SSR): their mock socket has no remote address. A real TCP connection
 * always has one, so a client cannot pass itself off as internal.
 */
export function isNetworkRequest(event: any): boolean {
  return Boolean(event.node?.req?.socket?.remoteAddress);
}

// ============================================================================
// Blacklist Management
// ============================================================================

const BLACKLIST_KEY = 'ddos:blacklist';
const BLACKLIST_DURATION_BASE = 300; // 5 minutes base
const MAX_BLACKLIST_DURATION = 86400; // 24 hours max

/**
 * Check if an IP is blacklisted
 */
export async function isBlacklisted(ip: string): Promise<boolean> {
  const normalizedIP = rateLimitSubject(ip);

  try {
    const data = await redis.hget(BLACKLIST_KEY, normalizedIP);
    if (!data) return false;

    const entry: BlacklistEntry = JSON.parse(data);
    if (entry.expiresAt < Date.now()) {
      await redis.hdel(BLACKLIST_KEY, normalizedIP);
      return false;
    }
    return true;
  } catch {
    // Fallback to memory
    const entry = memoryBlacklist.get(normalizedIP);
    if (!entry) return false;
    if (entry.expiresAt < Date.now()) {
      memoryBlacklist.delete(normalizedIP);
      return false;
    }
    return true;
  }
}

/**
 * Add IP to blacklist with progressive duration
 */
export async function blacklistIP(
  ip: string,
  reason: string,
  previousViolations: number = 0,
  /** False when the caller already sends its own, more specific alert */
  notify = true
): Promise<void> {
  const normalizedIP = rateLimitSubject(ip);
  const violations = previousViolations + 1;

  // Progressive penalty: doubles each time, up to max
  const duration =
    Math.min(
      BLACKLIST_DURATION_BASE * Math.pow(2, violations - 1),
      MAX_BLACKLIST_DURATION
    ) * 1000;

  const entry: BlacklistEntry = {
    reason,
    expiresAt: Date.now() + duration,
    violations,
  };

  console.warn(
    `[DDoS] Blacklisting IP ${normalizedIP.slice(0, 8)}... for ${duration / 1000}s. Reason: ${reason}`
  );

  try {
    await redis.hset(BLACKLIST_KEY, normalizedIP, JSON.stringify(entry));
    await redis.expire(BLACKLIST_KEY, MAX_BLACKLIST_DURATION);
  } catch {
    memoryBlacklist.set(normalizedIP, entry);
  }

  if (!notify) return;
  void sendSecurityAlert(SecurityAlertType.IP_BLACKLISTED, {
    title: 'IP temporarily blocked',
    description: `${reason}: blocked for ${duration / 1000}s (violation ${violations})`,
    ip: normalizedIP,
  }).catch(() => {});
}

// Redis may execute an increment after the client has timed out. Schedule
// expiry in the same transaction so the counter cannot outlive its window.
// NX preserves an existing deadline and repairs counters left without one.
async function incrementWindow(key: string, seconds: number): Promise<number> {
  const result = await redis.multi().incr(key).expire(key, seconds, 'NX').exec();
  const count = result?.[0]?.[1];
  if (typeof count !== 'number' || typeof result?.[1]?.[1] !== 'number') {
    throw new Error('Failed to update rate limit window');
  }
  return count;
}

// How long a blacklisting is remembered: the next one within this time lasts
// twice as long. Kept apart from the blacklist entry, which is dropped as
// soon as it expires and so never held more than one violation.
const OFFENCE_MEMORY_SEC = 86400;
const memoryOffences = new Map<string, RateLimitEntry>();

/**
 * Count this blacklisting and return how many the address already had in the
 * last 24 hours
 */
async function previousOffences(ip: string): Promise<number> {
  const subject = rateLimitSubject(ip);
  const key = `ddos:offences:${subject}`;

  try {
    const count = await incrementWindow(key, OFFENCE_MEMORY_SEC);
    return count - 1;
  } catch {
    const now = Date.now();
    const entry = memoryOffences.get(subject);
    if (!entry || entry.resetAt < now) {
      memoryOffences.set(subject, { count: 1, resetAt: now + OFFENCE_MEMORY_SEC * 1000 });
      return 0;
    }
    return entry.count++;
  }
}

// Exceeding a limit answers 429. Only an address that keeps exceeding limits
// gets blacklisted: a member posting quickly, or people sharing an address
// (VPN exit, carrier NAT), must not lose the whole site over one burst.
const STRIKES_BEFORE_BLACKLIST = 3;
const STRIKE_MEMORY_SEC = 3600;

/**
 * Record that the address exceeded a limit. One strike per limiter window,
 * however many requests were refused in it: returns the strikes of the last
 * hour when this request added one, 0 when the window already had its strike
 * (the rest of a burst must not each count, or each lengthen a ban) or when
 * Redis is down (the request is refused, nobody is banned).
 */
async function addStrike(subject: string, prefix: string, windowSec: number): Promise<number> {
  const key = `ddos:strikes:${subject}`;
  try {
    const first = await redis.set(
      `ddos:strike-mark:${prefix}:${subject}`,
      '1',
      'EX',
      windowSec,
      'NX'
    );
    if (first !== 'OK') return 0;
    return await incrementWindow(key, STRIKE_MEMORY_SEC);
  } catch {
    return 0;
  }
}

// ============================================================================
// Rate Limiting (Redis-backed with memory fallback)
// ============================================================================

/**
 * Rate limit using Redis sliding window
 */
async function rateLimitRedis(
  key: string,
  windowSec: number,
  maxRequests: number
): Promise<{ remaining: number; blocked: boolean; retryAfter?: number }> {
  const now = Date.now();
  const windowMs = windowSec * 1000;
  const windowStart = now - windowMs;

  // Use sorted set for sliding window
  const redisKey = `ratelimit:${key}`;

  try {
    // Remove old entries and add current request atomically
    const multi = redis.multi();
    multi.zremrangebyscore(redisKey, 0, windowStart);
    multi.zadd(redisKey, now.toString(), `${now}:${Math.random()}`);
    multi.zcard(redisKey);
    multi.expire(redisKey, windowSec + 1);

    const results = await multi.exec();
    const count = (results?.[2]?.[1] as number) || 0;

    if (count > maxRequests) {
      // Calculate retry after based on oldest request in window
      const oldestResult = await redis.zrange(redisKey, 0, 0, 'WITHSCORES');
      const oldestTime =
        oldestResult.length >= 2 ? parseInt(oldestResult[1]!) : now;
      const retryAfter = Math.ceil((oldestTime + windowMs - now) / 1000);

      return {
        remaining: 0,
        blocked: true,
        retryAfter: Math.max(1, retryAfter),
      };
    }

    return { remaining: maxRequests - count, blocked: false };
  } catch (err) {
    console.warn(
      '[RateLimit] Redis error, falling back to memory:',
      (err as Error).message
    );
    return rateLimitMemory(key, windowSec, maxRequests);
  }
}

/**
 * Rate limit using in-memory store (fallback)
 */
function rateLimitMemory(
  key: string,
  windowSec: number,
  maxRequests: number
): { remaining: number; blocked: boolean; retryAfter?: number } {
  const now = Date.now();
  const windowMs = windowSec * 1000;

  const entry = memoryStore.get(key);

  if (!entry || entry.resetAt < now) {
    memoryStore.set(key, { count: 1, resetAt: now + windowMs });
    return { remaining: maxRequests - 1, blocked: false };
  }

  if (entry.count >= maxRequests) {
    const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
    return { remaining: 0, blocked: true, retryAfter };
  }

  entry.count++;
  return { remaining: maxRequests - entry.count, blocked: false };
}

// ============================================================================
// Main Rate Limit Function
// ============================================================================

/**
 * Check and apply rate limit
 * Returns remaining requests or throws 429 error
 */
export async function rateLimit(
  event: any,
  options: RateLimitOptions
): Promise<number> {
  const {
    windowSec,
    maxRequests,
    prefix = 'rl',
    useRedis = true,
    progressive = false,
  } = options;

  const ip = getClientIP(event);
  const normalizedIP = rateLimitSubject(ip);

  // Check blacklist first
  if (await isBlacklisted(normalizedIP)) {
    throw createError({
      statusCode: 403,
      message: 'Access temporarily blocked',
    });
  }

  const key = `${prefix}:${normalizedIP}`;

  const result = useRedis
    ? await rateLimitRedis(key, windowSec, maxRequests)
    : rateLimitMemory(key, windowSec, maxRequests);

  if (result.blocked) {
    // Progressive penalty: blacklist only after repeated rate limit violations
    if (progressive) {
      const strikes = await addStrike(normalizedIP, prefix, windowSec);
      if (strikes >= STRIKES_BEFORE_BLACKLIST) {
        await blacklistIP(
          normalizedIP,
          'Repeated rate limit violations',
          await previousOffences(normalizedIP)
        );
      }
    }

    throw createError({
      statusCode: 429,
      message: 'Too many requests',
      data: { retryAfter: result.retryAfter },
    });
  }

  return result.remaining;
}

// ============================================================================
// DDoS Detection
// ============================================================================

const DDOS_DETECTION_WINDOW = 10; // 10 seconds
const DDOS_THRESHOLD = 100; // 100 requests in 10 seconds = attack

/**
 * Check for DDoS patterns and auto-blacklist
 */
export async function detectDDoS(
  event: any,
  /** True when the caller has just checked the blacklist for this request */
  blacklistChecked = false
): Promise<void> {
  const ip = getClientIP(event);
  const normalizedIP = rateLimitSubject(ip);

  if (!blacklistChecked && (await isBlacklisted(normalizedIP))) {
    throw createError({
      statusCode: 403,
      message: 'Access temporarily blocked',
    });
  }

  const key = `ddos:detect:${normalizedIP}`;

  try {
    const count = await incrementWindow(key, DDOS_DETECTION_WINDOW);

    if (count > DDOS_THRESHOLD) {
      await blacklistIP(
        normalizedIP,
        'DDoS pattern detected',
        await previousOffences(normalizedIP)
      );
      throw createError({
        statusCode: 403,
        message: 'Access temporarily blocked',
      });
    }
  } catch (err) {
    if ((err as any).statusCode === 403) throw err;
    // Redis error, continue without DDoS detection
  }
}

// ============================================================================
// Rate Limit Presets
// ============================================================================

/**
 * Default rate limit configs for different endpoint types
 */
export const RATE_LIMITS = {
  // Public read endpoints - generous limits
  public: { windowSec: 60, maxRequests: 100, prefix: 'pub', progressive: true },

  // Upload/mutation endpoints - stricter
  mutation: {
    windowSec: 60,
    maxRequests: 10,
    prefix: 'mut',
    progressive: true,
  },

  // Admin endpoints - moderate
  admin: { windowSec: 60, maxRequests: 30, prefix: 'adm' },

  // Tracker announce - very generous (clients announce frequently)
  tracker: {
    windowSec: 60,
    maxRequests: 200,
    prefix: 'trk',
    progressive: true,
  },

  // Auth endpoints - strict to prevent brute force
  auth: { windowSec: 300, maxRequests: 5, prefix: 'auth', progressive: true },

  // Login attempts - strict, without auto-blacklist (shared IPs, typos)
  login: { windowSec: 300, maxRequests: 10, prefix: 'login' },

  // Search - moderate
  search: { windowSec: 60, maxRequests: 30, prefix: 'search' },

  // Download - moderate
  download: { windowSec: 60, maxRequests: 20, prefix: 'dl' },

  pollVote: { windowSec: 60, maxRequests: 20, prefix: 'poll-vote' },

  // Watchlist buttons - quick clicks down a list, without auto-blacklist
  watchlist: { windowSec: 60, maxRequests: 60, prefix: 'watch' },

  // Shoutbox - chat pace, without auto-blacklist
  shout: { windowSec: 30, maxRequests: 10, prefix: 'shout' },
  shoutReact: { windowSec: 30, maxRequests: 30, prefix: 'shreact' },
};

// ============================================================================
// Middleware Helper
// ============================================================================

/**
 * Apply rate limit with DDoS detection
 */
export async function protectEndpoint(
  event: any,
  limitType: keyof typeof RATE_LIMITS
): Promise<number> {
  await detectDDoS(event);
  return rateLimit(event, RATE_LIMITS[limitType]);
}

// ============================================================================
// Per-account login failures
// ============================================================================
// IP limits do not stop a distributed guesser, so failures are counted per
// username too. Every username is counted, existing or not, so a lockout
// never tells whether an account exists.
//
// Two counters, because a single one let anyone lock a member out by sending
// ten wrong passwords for their name:
// - per username and source address: that source is refused, nobody else is
// - per username, all sources: logins are paused, except from a browser that
//   already signed in to the account (server/utils/knownDevice.ts)

const ACCOUNT_FAILURE_WINDOW_SEC = 15 * 60;
const ACCOUNT_MAX_FAILURES = 10;
/** Across all addresses, before logins from unknown browsers are paused */
const ACCOUNT_MAX_FAILURES_ALL_SOURCES = 20;

function accountFailureKey(username: string, ip?: string): string {
  const name = username.trim().toLowerCase();
  return ip
    ? `ratelimit:login-fail:${name}:${rateLimitSubject(ip)}`
    : `ratelimit:login-fail:${name}`;
}

async function recentFailures(key: string): Promise<number> {
  await redis.zremrangebyscore(key, 0, Date.now() - ACCOUNT_FAILURE_WINDOW_SEC * 1000);
  return redis.zcard(key);
}

/**
 * Throws 429 when this source, or the account as a whole, has too many recent
 * failed logins. `knownDevice`: the browser holds the token of an earlier
 * successful login to this account, which lifts the account-wide pause.
 */
export async function assertAccountNotLocked(
  username: string,
  ip?: string,
  knownDevice = false
): Promise<void> {
  const tooMany = () =>
    createError({
      statusCode: 429,
      message: 'Too many failed attempts for this account, try again later',
    });
  try {
    if (ip && (await recentFailures(accountFailureKey(username, ip))) >= ACCOUNT_MAX_FAILURES) {
      throw tooMany();
    }
    if (
      !knownDevice &&
      (await recentFailures(accountFailureKey(username))) >= ACCOUNT_MAX_FAILURES_ALL_SOURCES
    ) {
      throw tooMany();
    }
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode === 429) throw err;
    // Redis down: the per-IP limits still apply
    console.warn('[RateLimit] Account lockout check skipped:', (err as Error).message);
  }
}

export async function recordAccountFailure(username: string, ip?: string): Promise<void> {
  const now = Date.now();
  const member = `${now}:${Math.random()}`;
  const allSources = accountFailureKey(username);
  const multi = redis
    .multi()
    .zadd(allSources, now, member)
    .zcard(allSources)
    .expire(allSources, ACCOUNT_FAILURE_WINDOW_SEC);
  if (ip) {
    const source = accountFailureKey(username, ip);
    multi.zadd(source, now, member).expire(source, ACCOUNT_FAILURE_WINDOW_SEC);
  }
  const result = await multi.exec().catch((err) => {
    console.warn('[RateLimit] Account failure not recorded:', err.message);
    return null;
  });

  // Alert once, when logins get paused (not on every later attempt)
  if (Number(result?.[1]?.[1] ?? 0) === ACCOUNT_MAX_FAILURES_ALL_SOURCES) {
    void sendSecurityAlert(
      SecurityAlertType.BRUTE_FORCE_DETECTED,
      {
        title: 'Login brute force on one account',
        description: `${ACCOUNT_MAX_FAILURES_ALL_SOURCES} failed logins in ${ACCOUNT_FAILURE_WINDOW_SEC / 60} min: logins to this account are paused, except from browsers that already signed in to it`,
        ip,
        details: { username: username.trim() },
      },
      `user:${username.trim().toLowerCase()}`
    ).catch(() => {});
  }
}
