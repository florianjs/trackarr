/**
 * Request checks applied by the security middleware before any handler runs.
 * Pure functions: the middleware feeds them headers, tests feed them values.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// ============================================================================
// Requests sent by another site (CSRF, forced requests)
// ============================================================================

export interface FetchContext {
  method: string;
  /** Sec-Fetch-Site */
  site?: string;
  /** Sec-Fetch-Mode */
  mode?: string;
  /** Sec-Fetch-Dest */
  dest?: string;
  origin?: string;
  /** Hosts this server answers as (Host, X-Forwarded-Host) */
  hosts: (string | undefined)[];
}

function originHost(origin: string): string | null {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    // "null" (sandboxed frame, redirect across origins) and garbage
    return null;
  }
}

/**
 * True when a browser was made to send this request by a page of another
 * origin, and it is not a visitor following a link.
 *
 * The session cookie is SameSite=Lax, which stops other sites but not other
 * origins of the same site: a page on any sibling subdomain could post a form
 * here with the visitor's cookie. Browsers say where a request comes from
 * (Fetch Metadata), so anything but a link click from elsewhere is refused.
 * Clients that are not browsers (feed readers, the upload CLI, the *arr apps)
 * send none of these headers and are not concerned.
 */
export function isForeignBrowserRequest(ctx: FetchContext): boolean {
  const method = ctx.method.toUpperCase();
  const site = ctx.site?.toLowerCase();

  if (site) {
    if (site === 'same-origin' || site === 'none') return false;
    // same-site or cross-site: only opening a page or a file from a link
    return !(SAFE_METHODS.has(method) && ctx.mode === 'navigate' && ctx.dest === 'document');
  }

  // Browser without Fetch Metadata: writes must come from our own origin
  if (SAFE_METHODS.has(method) || !ctx.origin) return false;
  const host = originHost(ctx.origin);
  return !host || !ctx.hosts.some((h) => h?.toLowerCase() === host);
}

/**
 * True when a page made the browser ask for this URL (image, script, frame,
 * link, redirect) rather than the visitor typing it or a tool requesting it.
 * Such a request says nothing about the visitor: banning on it would let
 * anyone who can show them an <img> lock them out.
 */
export function isPageInitiated(headers: { site?: string; referer?: string }): boolean {
  const site = headers.site?.toLowerCase();
  if (site) return site !== 'none';
  return Boolean(headers.referer);
}

// ============================================================================
// Request bodies
// ============================================================================

/** JSON bodies: the largest legitimate one is a 50,000 character post */
export const MAX_JSON_BODY_BYTES = 1024 * 1024;
/** File uploads: 10 MB artwork plus multipart overhead */
export const MAX_MULTIPART_BODY_BYTES = 11 * 1024 * 1024;

// The routes that take a file. Everywhere else a multipart body is refused:
// allowed on every route, its larger cap would let a burst of requests to any
// endpoint (login included) buffer eleven times more than JSON can.
const UPLOAD_ROUTES = new Set([
  '/api/torrents',
  '/api/v1/uploads',
  '/api/users/me/avatar',
  '/api/admin/trophies',
  '/api/admin/logo',
  '/api/admin/favicon',
  '/api/admin/appearance/image',
]);

// Artwork uploads accept files only on valid torrent paths
const POSTER_ROUTE = /^\/api\/torrents\/[0-9a-fA-F]{40}\/(?:poster|banner)$/;

export function isUploadRoute(method: string, pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '');
  if (method.toUpperCase() === 'PUT' && path === '/api/admin/plugins') return true;
  if (method.toUpperCase() === 'PUT' && /^\/api\/admin\/appearance\/(?:home|publish)$/.test(path)) return true;
  return method.toUpperCase() === 'POST' && (UPLOAD_ROUTES.has(path) || POSTER_ROUTE.test(path));
}

export interface BodyHeaders {
  method: string;
  contentType?: string;
  contentLength?: string;
  transferEncoding?: string;
  /** The route takes a file (isUploadRoute): multipart is accepted */
  upload?: boolean;
}

export interface BodyProblem {
  statusCode: 411 | 413 | 415;
  message: string;
}

/**
 * Why the body of an API request must not be read, or null when it may.
 * Handlers buffer the whole body before validating it, so its size has to be
 * known and bounded first: without this, a few large uploads to any endpoint
 * fill the memory of the process. Only JSON is accepted, and multipart on
 * the routes that take a file: a form from another origin cannot send JSON.
 */
export function bodyProblem(headers: BodyHeaders): BodyProblem | null {
  if (SAFE_METHODS.has(headers.method.toUpperCase())) return null;

  const declared = headers.contentLength?.trim();
  if (!declared) {
    // No length: either no body at all, or a stream of unknown size
    return headers.transferEncoding
      ? { statusCode: 411, message: 'Content-Length required' }
      : null;
  }
  if (!/^\d+$/.test(declared)) {
    return { statusCode: 411, message: 'Content-Length required' };
  }
  const length = Number(declared);
  if (length === 0) return null;

  const type = (headers.contentType ?? '').split(';')[0]!.trim().toLowerCase();
  const limit =
    type === 'multipart/form-data' && headers.upload
      ? MAX_MULTIPART_BODY_BYTES
      : type === 'application/json'
        ? MAX_JSON_BODY_BYTES
        : null;
  if (limit === null) {
    return { statusCode: 415, message: 'Unsupported content type' };
  }
  return length > limit ? { statusCode: 413, message: 'Request body too large' } : null;
}

// ============================================================================
// Query strings
// ============================================================================

/** Longest value any endpoint takes in a query parameter */
export const MAX_QUERY_VALUE_LENGTH = 2048;

/**
 * Query values are only checked for size. Queries are parameterized and
 * output is escaped where it is rendered, so matching "attack patterns" here
 * protected nothing, refused ordinary searches (an apostrophe was enough) and
 * its regular expressions could be made to run for minutes on one request.
 */
export function hasOversizedQueryValue(query: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(query)) {
    if (key.length > MAX_QUERY_VALUE_LENGTH) return true;
    const values = Array.isArray(value) ? value : [value];
    for (const v of values) {
      if (typeof v === 'string' && v.length > MAX_QUERY_VALUE_LENGTH) return true;
    }
  }
  return false;
}
