/**
 * Footer links configured by admins (icon + label + URL).
 * Shared between app (editor, rendering) and server (validation).
 */

export interface FooterLink {
  icon: string;
  label: string;
  url: string;
}

/**
 * Icons offered in the admin editor: Phosphor set, bundled locally with the
 * app (@iconify-json/ph via @nuxt/icon). Nothing is fetched from a third party.
 */
export const FOOTER_ICONS = [
  'ph:globe',
  'ph:github-logo',
  'ph:gitlab-logo',
  'ph:discord-logo',
  'ph:telegram-logo',
  'ph:x-logo',
  'ph:mastodon-logo',
  'ph:reddit-logo',
  'ph:youtube-logo',
  'ph:twitch-logo',
  'ph:instagram-logo',
  'ph:facebook-logo',
  'ph:pinterest-logo',
  'ph:tiktok-logo',
  'ph:linkedin-logo',
  'ph:threads-logo',
  'ph:whatsapp-logo',
  'ph:snapchat-logo',
  'ph:tumblr-logo',
  'ph:spotify-logo',
  'ph:soundcloud-logo',
  'ph:patreon-logo',
  'ph:medium-logo',
  'ph:behance-logo',
  'ph:dribbble-logo',
  'ph:steam-logo',
  'ph:goodreads-logo',
  'ph:lastfm-logo',
  'ph:matrix-logo',
  'ph:envelope',
  'ph:book-open',
  'ph:heart',
  'ph:rss',
  'ph:link',
] as const;

export const MAX_FOOTER_LINKS = 8;

/** Footer icon size in pixels; the default matches Tailwind's text-lg (1.125rem) */
export const DEFAULT_FOOTER_ICON_SIZE = 18;
export const MIN_FOOTER_ICON_SIZE = 12;
export const MAX_FOOTER_ICON_SIZE = 32;

const TRACKARR_DISCORD_INVITE = 'https://discord.gg/pC5J6aPmsU';

/** Earlier default invites, now expired */
const EXPIRED_DISCORD_INVITES = ['https://discord.gg/bbbkCPkdRk', 'https://discord.gg/GRFu35djvz'];

export const DEFAULT_FOOTER_LINKS: FooterLink[] = [
  { icon: 'ph:globe', label: 'Website', url: 'https://florianargaud.com/' },
  { icon: 'ph:github-logo', label: 'GitHub', url: 'https://github.com/florianjs/trackarr' },
  { icon: 'ph:discord-logo', label: 'Discord', url: TRACKARR_DISCORD_INVITE },
];

/**
 * Stored links that still carry an expired default invite get the current one.
 * Saving the footer stores the whole list, defaults included, so a site that
 * saved it once would otherwise keep a dead link. Other links are untouched.
 */
export function refreshExpiredInvites(links: FooterLink[]): FooterLink[] {
  return links.map((link) =>
    EXPIRED_DISCORD_INVITES.includes(link.url) ? { ...link, url: TRACKARR_DISCORD_INVITE } : link
  );
}

function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return ['https:', 'http:', 'mailto:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

/**
 * Validate a footer icon size: whole pixels between MIN and MAX. Accepts the
 * numeric string stored in the settings table and the number sent by the API.
 * Returns null when invalid.
 */
export function parseFooterIconSize(raw: unknown): number | null {
  const size =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : Number.NaN;
  if (!Number.isInteger(size) || size < MIN_FOOTER_ICON_SIZE || size > MAX_FOOTER_ICON_SIZE) {
    return null;
  }
  return size;
}

/**
 * Validate links coming from the admin or the database. Returns null when
 * anything is invalid (unknown icon, non http(s)/mailto URL, too many links).
 */
export function parseFooterLinks(raw: unknown): FooterLink[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_FOOTER_LINKS) return null;

  const links: FooterLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const { icon, label, url } = item as Record<string, unknown>;
    if (typeof icon !== 'string' || !(FOOTER_ICONS as readonly string[]).includes(icon)) return null;
    if (typeof label !== 'string' || label.trim().length === 0 || label.length > 50) return null;
    if (typeof url !== 'string' || url.length > 500 || !isSafeUrl(url.trim())) return null;
    links.push({ icon, label: label.trim(), url: url.trim() });
  }
  return links;
}
