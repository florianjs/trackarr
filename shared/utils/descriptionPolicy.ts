/**
 * What member-written descriptions (Markdown or BBCode) may contain once
 * rendered. Scripts are already out (DOMPurify, CSP); this is about markup
 * that needs no script to do harm: a <style> restyling the whole page, a
 * fixed banner or a form imitating the sign-in, an image whose URL is one of
 * our own endpoints (every viewer's browser requests it), and what points
 * outside the site (a phishing page one click away, an image host logging
 * the address of every viewer).
 *
 * app/utils/markdown.ts applies these rules through DOMPurify.
 */

import { z } from 'zod';

export const DESCRIPTION_TAGS = [
  'p', 'br', 'hr', 'span', 'div',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li',
  'blockquote', 'cite', 'pre', 'code',
  'details', 'summary',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'a', 'img',
];

/** No class or id (the page's own styles would apply), no event handlers */
export const DESCRIPTION_ATTRS = ['href', 'src', 'alt', 'title', 'style', 'start', 'colspan', 'rowspan'];

// The inline styles BBCode produces (shared/utils/bbcode.ts), and nothing
// that moves, overlays or loads: no position, no url()
const STYLE_RULES: Record<string, RegExp> = {
  'text-align': /^(left|right|center|justify)$/,
  'font-size': /^(0?\.\d{1,3}|[1-3](\.\d{1,3})?)em$/,
  color: /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]{3,20})$/i,
};

/** Keep the allowed declarations of a style attribute ('' when none is left) */
export function filterStyle(style: string): string {
  return style
    .split(';')
    .map((declaration) => {
      const at = declaration.indexOf(':');
      if (at < 0) return null;
      const property = declaration.slice(0, at).trim().toLowerCase();
      const value = declaration.slice(at + 1).trim();
      return STYLE_RULES[property]?.test(value) ? `${property}:${value}` : null;
    })
    .filter((declaration): declaration is string => declaration !== null)
    .join(';');
}

// ============================================================================
// Links and images to other sites (admin setting, Security tab)
// ============================================================================

export interface DescriptionPolicy {
  /** How non-trusted links to other sites are handled */
  externalLinkMode: ExternalLinkMode;
  /**
   * The setting that existed before externalLinkMode, derived from it. Pages
   * opened before an update and an older server only read this one: without it
   * they would open every link. Never read it here.
   */
  blockExternalLinks?: boolean;
  /** Images hosted on other sites are not loaded */
  blockExternalImages: boolean;
  /** Hosts, subdomains included, that stay allowed for both */
  trustedHosts: string[];
}

export const EXTERNAL_LINK_MODES = ['block', 'direct', 'warn'] as const;
export type ExternalLinkMode = (typeof EXTERNAL_LINK_MODES)[number];

/** Pixhost: where the upload assistant stores screenshots (server/utils/pixhost.ts) */
export const DEFAULT_TRUSTED_HOSTS = ['pixhost.to', 'pixhost.cc', 'pixho.st'];

/** Closed by default: an admin opens what their community needs */
export const DEFAULT_DESCRIPTION_POLICY: DescriptionPolicy = {
  externalLinkMode: 'block',
  blockExternalLinks: true,
  blockExternalImages: true,
  trustedHosts: DEFAULT_TRUSTED_HOSTS,
};

export const MAX_TRUSTED_HOSTS = 100;

const hostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, 'Invalid host name');

const descriptionPolicyInputSchema = z.object({
  externalLinkMode: z.enum(EXTERNAL_LINK_MODES).optional(),
  // Before the warning mode existed, this was the only control. Keep old
  // settings and API clients on their established behavior.
  blockExternalLinks: z.boolean().optional(),
  blockExternalImages: z.boolean(),
  trustedHosts: z
    .array(hostSchema)
    .max(MAX_TRUSTED_HOSTS)
    .transform((hosts) => [...new Set(hosts)]),
});

export const descriptionPolicySchema = descriptionPolicyInputSchema.transform((policy): DescriptionPolicy => {
  const externalLinkMode = policy.externalLinkMode ?? (policy.blockExternalLinks === false ? 'direct' : 'block');
  return {
    externalLinkMode,
    // Older readers have no warning page: they show the address as text
    blockExternalLinks: externalLinkMode !== 'direct',
    blockExternalImages: policy.blockExternalImages,
    trustedHosts: policy.trustedHosts,
  };
});

/** Stored setting to policy; anything missing or malformed falls back to the default */
export function parseDescriptionPolicy(raw: string | null | undefined): DescriptionPolicy {
  if (!raw) return DEFAULT_DESCRIPTION_POLICY;
  try {
    const parsed = descriptionPolicySchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_DESCRIPTION_POLICY;
  } catch {
    return DEFAULT_DESCRIPTION_POLICY;
  }
}

export function isTrustedHost(hostname: string, trustedHosts: string[]): boolean {
  const host = hostname.toLowerCase();
  return trustedHosts.some((trusted) => host === trusted || host.endsWith(`.${trusted}`));
}

export type UrlVerdict =
  /** May be used as is */
  | { kind: 'ok'; href: string }
  /** Points to another site that the policy does not allow */
  | { kind: 'external'; href: string; host: string }
  /** Points to a local warning page before the member chooses to continue */
  | { kind: 'warn'; href: string; host: string }
  /** Not a web URL (javascript:, data:), or one of our own pages used as an image */
  | { kind: 'invalid' };

function parseUrl(raw: string, siteOrigin: string): URL | null {
  try {
    const url = new URL(raw.trim(), siteOrigin);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

function externalVerdict(url: URL, blocked: boolean, trustedHosts: string[]): UrlVerdict {
  return blocked && !isTrustedHost(url.hostname, trustedHosts)
    ? { kind: 'external', href: url.href, host: url.hostname }
    : { kind: 'ok', href: url.href };
}

function externalLinkVerdict(url: URL, policy: DescriptionPolicy): UrlVerdict {
  if (isTrustedHost(url.hostname, policy.trustedHosts)) return { kind: 'ok', href: url.href };
  if (policy.externalLinkMode === 'direct') return { kind: 'ok', href: url.href };
  if (policy.externalLinkMode === 'warn') return { kind: 'warn', href: url.href, host: url.hostname };
  return { kind: 'external', href: url.href, host: url.hostname };
}

/** Fragment-only destination keeps an external URL out of server access logs. */
export function externalWarningHref(href: string): string {
  return '/out#to=' + encodeURIComponent(href);
}

/** Read a destination from the warning-page fragment. Never accepts credentials. */
export function warningDestination(fragment: string, siteOrigin: string): URL | null {
  if (!fragment.startsWith('#to=')) return null;
  try {
    const raw = decodeURIComponent(fragment.slice(4));
    const url = parseUrl(raw, siteOrigin);
    return url && url.origin !== new URL(siteOrigin).origin ? url : null;
  } catch {
    return null;
  }
}

/**
 * May an <img> load this URL? On our own origin only uploaded files are
 * images: anything else would make each viewer's browser call that page or
 * API endpoint, with their session, just by opening the torrent.
 */
export function imageVerdict(
  raw: string,
  siteOrigin: string,
  policy: DescriptionPolicy = DEFAULT_DESCRIPTION_POLICY
): UrlVerdict {
  const url = parseUrl(raw, siteOrigin);
  if (!url) return { kind: 'invalid' };
  if (url.origin === new URL(siteOrigin).origin) {
    return url.pathname.startsWith('/uploads/') ? { kind: 'ok', href: url.href } : { kind: 'invalid' };
  }
  return externalVerdict(url, policy.blockExternalImages, policy.trustedHosts);
}

/**
 * The host to print after a clickable link to another site, or null. A link
 * can read "https://this-site/login" and lead elsewhere: only a text that is
 * exactly the address needs nothing. The host is in ASCII, so look-alike
 * letters show as xn--.
 */
export function linkHostLabel(
  text: string,
  href: string,
  siteOrigin: string,
  policy: DescriptionPolicy = DEFAULT_DESCRIPTION_POLICY
): string | null {
  const url = new URL(href);
  if (url.origin === new URL(siteOrigin).origin || isTrustedHost(url.hostname, policy.trustedHosts)) return null;
  const shown = text.trim();
  return shown === href || `${shown}/` === href ? null : url.host;
}

/** May a link point to this URL? Web links only; other sites as the policy says */
export function linkVerdict(
  raw: string,
  siteOrigin: string,
  policy: DescriptionPolicy = DEFAULT_DESCRIPTION_POLICY
): UrlVerdict {
  const url = parseUrl(raw, siteOrigin);
  if (!url) return { kind: 'invalid' };
  if (url.origin === new URL(siteOrigin).origin) return { kind: 'ok', href: url.href };
  return externalLinkVerdict(url, policy);
}
