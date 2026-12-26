/**
 * Security Middleware
 * Centralized security validation for all incoming requests
 * Implements request validation, suspicious activity detection, and security headers
 */

import { requireStaffNetwork, staffNetwork } from '../utils/staffNetwork';
import { isDemoMode } from '../utils/demo';
import {
  blacklistIP,
  detectDDoS,
  isBlacklisted,
  getClientIP,
  isNetworkRequest,
} from '../utils/rateLimit';
import { isHoneypotPath } from '../utils/honeypot';
import { SecurityAlertType, sendSecurityAlert } from '../utils/alerts';
import { getIpBan } from '../utils/bannedIps';
import { readAuthUser, sessionRejection } from '../utils/adminAuth';
import { buildCsp, isFramedPage } from '../utils/csp';
import { checkSession } from '../utils/sessionRules';
import {
  bodyProblem,
  hasOversizedQueryValue,
  isForeignBrowserRequest,
  isPageInitiated,
  isUploadRoute,
} from '../utils/requestGuards';

// ============================================================================
// Security Configuration
// ============================================================================

const BLOCKED_USER_AGENTS = [
  'sqlmap',
  'nikto',
  'masscan',
  'nmap',
  'zgrab',
  'dirbuster',
  'gobuster',
  'wfuzz',
  'hydra',
];

// ============================================================================
// Request Validation
// ============================================================================

/**
 * Check for blocked user agents
 */
function hasBlockedUserAgent(userAgent: string): boolean {
  const ua = userAgent.toLowerCase();
  return BLOCKED_USER_AGENTS.some((blocked) => ua.includes(blocked));
}

/**
 * Validate request path (without its query string)
 */
function isValidPath(pathname: string): boolean {
  // Block path traversal attempts (scanner targets: see honeypot below)
  return !pathname.includes('..') && !pathname.includes('//');
}

// ============================================================================
// Security Headers
// ============================================================================

/**
 * Apply security headers to response
 */
function applySecurityHeaders(event: any): void {
  const framed = isFramedPage(event.path || '');
  const headers: Record<string, string> = {
    // Session pages, API keys and personalised downloads must not be stored.
    // Public assets and public capabilities set their own policy.
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': framed ? 'SAMEORIGIN' : 'DENY',
    'X-XSS-Protection': '1; mode=block',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'X-DNS-Prefetch-Control': 'off',
    // Content Security Policy - pages get a nonce (server/plugins/csp-nonce.ts)
    'Content-Security-Policy': buildCsp(undefined, undefined, framed),
  };

  // Add HSTS in production
  if (process.env.NODE_ENV === 'production') {
    headers['Strict-Transport-Security'] =
      'max-age=31536000; includeSubDomains; preload';
  }

  for (const [key, value] of Object.entries(headers)) {
    setHeader(event, key, value);
  }
}

// ============================================================================
// Main Security Middleware
// ============================================================================

export default defineEventHandler(async (event) => {
  const path = event.path || '';
  // Logged and matched without the query string: it can hold a passkey or an
  // API key (feeds, Torznab)
  const pathname = path.split('?')[0] ?? '';
  const method = event.method;

  // Skip security checks for static assets
  if (path.startsWith('/_nuxt/') || path.startsWith('/favicon')) {
    return;
  }

  // Apply security headers
  applySecurityHeaders(event);

  // Includes channel management and moderation on the demo.
  if (isDemoMode() && /^\/api\/(?:admin\/|mod\/)?shoutbox(?:\/|$)/i.test(pathname)) {
    throw createError({ statusCode: 404, message: 'Shoutbox is disabled on the demo.' });
  }

  // Only the admin preview endpoint can resolve an audience. Even reading
  // the live quest board may grant rewards, so never treat it as a preview.
  if (path.includes('?') && /^\/api\/(?:plugins|quests|shoutbox|auth\/register|admin\/(?:plugins|quests|shoutbox))(?:\/|$)/i.test(pathname)
      && pathname !== '/api/admin/plugins/preview') {
    const query = getQuery(event);
    if (['preview', 'audience', 'role'].some(key => Object.hasOwn(query, key))) {
      throw createError({ statusCode: 400, message: 'Use the read-only plugin preview' });
    }
  }

  // Get client info
  const ip = getClientIP(event);
  const userAgent = getHeader(event, 'user-agent') || '';

  // In-process calls ($fetch during SSR) have no socket peer, so every one of
  // them resolves to 'unknown': counted together they trip the DDoS detector
  // and the blacklisted 'unknown' takes every page down. The page request that
  // issued them already went through these checks with the real IP.
  const internal = !isNetworkRequest(event);

  // 1. Check IP Ban (permanent bans, kept in memory)
  if (ip && !internal) {
    const banReason = await getIpBan(ip);
    if (banReason !== undefined) {
      // The reason names the banned user: never show it to whoever shares the IP
      throw createError({
        statusCode: 403,
        message: 'Access denied: IP banned',
      });
    }
  }

  // Check IP blacklist (Temporary rate-limit bans)
  if (!internal && (await isBlacklisted(ip))) {
    console.warn(`[Security] Blocked blacklisted IP: ${ip.slice(0, 8)}...`);
    throw createError({
      statusCode: 403,
      message: 'Access denied',
    });
  }

  // Check for blocked user agents
  if (hasBlockedUserAgent(userAgent)) {
    console.warn(
      `[Security] Blocked suspicious user agent: ${userAgent.slice(0, 50)}...`
    );
    throw createError({
      statusCode: 403,
      message: 'Access denied',
    });
  }

  // Requests a page of another origin made the browser send (forms, scripts,
  // images): refused before they count against the visitor or reach a handler
  if (
    !internal &&
    isForeignBrowserRequest({
      method,
      site: getHeader(event, 'sec-fetch-site'),
      mode: getHeader(event, 'sec-fetch-mode'),
      dest: getHeader(event, 'sec-fetch-dest'),
      origin: getHeader(event, 'origin'),
      hosts: [getHeader(event, 'host'), getHeader(event, 'x-forwarded-host')],
    })
  ) {
    throw createError({ statusCode: 403, message: 'Cross-site request refused' });
  }

  // Honeypot paths: nobody but a scanner asks for them. Look like any other
  // missing page, alert the admins and block the IP for a while.
  if (isHoneypotPath(pathname)) {
    // A page can make a visitor's browser request any URL (an <img> in a
    // torrent description is enough): that is not a scan, so no ban
    const pageInitiated = isPageInitiated({
      site: getHeader(event, 'sec-fetch-site'),
      referer: getHeader(event, 'referer'),
    });
    if (!pageInitiated) {
      console.warn(`[Security] Honeypot path probed: ${pathname.slice(0, 100)}`);
      void sendSecurityAlert(SecurityAlertType.HONEYPOT_TRIGGERED, {
        title: 'Honeypot path probed',
        description: process.env.HONEYPOT_BAN === 'false'
          ? 'A scanner requested a trap path'
          : 'A scanner requested a trap path: IP temporarily blocked',
        ip,
        endpoint: pathname.slice(0, 200),
        userAgent: userAgent.slice(0, 200),
      }).catch(() => {});
      if (ip && process.env.HONEYPOT_BAN !== 'false') {
        await blacklistIP(ip, `Honeypot: ${pathname.slice(0, 100)}`, 0, false);
      }
    }
    throw createError({ statusCode: 404, message: 'Page not found' });
  }

  // Validate request path
  if (!isValidPath(pathname)) {
    console.warn(`[Security] Blocked suspicious path: ${pathname.slice(0, 200)}`);
    throw createError({
      statusCode: 400,
      message: 'Invalid request',
    });
  }

  // Validate query parameters for API routes
  if (pathname.startsWith('/api/')) {
    const query = getQuery(event) as Record<string, unknown>;
    if (hasOversizedQueryValue(query)) {
      console.warn(`[Security] Blocked oversized query params on ${pathname}`);
      throw createError({
        statusCode: 400,
        message: 'Invalid request parameters',
      });
    }

    // Handlers buffer the body: refuse it here when too large, of unknown
    // size, or of a type only a foreign form would send
    if (!internal) {
      const problem = bodyProblem({
        method,
        upload: isUploadRoute(method, pathname),
        contentType: getHeader(event, 'content-type'),
        contentLength: getHeader(event, 'content-length'),
        transferEncoding: getHeader(event, 'transfer-encoding'),
      });
      if (problem) throw createError(problem);
    }

    // DDoS detection for API routes (blacklist already checked above)
    if (!internal) await detectDDoS(event, true);
  }

  // Rate limit check for tracker endpoints (high volume)
  if (!internal && (pathname.includes('/announce') || pathname.includes('/scrape'))) {
    await detectDDoS(event, true);
  }

  // 2. Check User Ban and session revocation (for authenticated sessions)
  // Skip for auth routes and Torznab API (has its own passkey auth)
  const checkNetwork = staffNetwork.configured && !internal;
  if (checkNetwork || (!pathname.startsWith('/api/auth/') && !pathname.startsWith('/api/torznab'))) {
    const session = await getUserSession(event);

    if (session.user) {
      // Check DB for ban status
      const dbUser = await readAuthUser(session.user.id);

      // Banned, or revoked: session_version bumped since the cookie was
      // issued (ban, sign out everywhere). Read on every request, so
      // revocation applies at once on every node.
      const check = checkSession(session.sessionVersion, dbUser);
      if (check !== 'valid') {
        // Clear session immediately
        await clearUserSession(event);

        // API requests fail (403 banned, 401 revoked); pages render signed out
        if (pathname.startsWith('/api/')) {
          throw sessionRejection(check);
        }
      } else {
        if (checkNetwork && dbUser && !staffNetwork.allows(dbUser, ip)) {
          await clearUserSession(event);
          requireStaffNetwork(dbUser, ip);
        }
        // Cache DB state to avoid redundant queries in requireAuthSession
        event.context.authUser = dbUser;
      }
    }
  }
});
