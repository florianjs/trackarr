import { z } from 'zod';

/**
 * Admin-defined arrangement of the member shell: sidebar menu, top bar and
 * account menu. Stored as the `layout` section of the appearance setting.
 *
 * This only decides what is displayed. Hiding an entry never replaces the
 * permission checks of the page behind it.
 */

export const NAV_ITEMS = {
  home: { to: '/', label: 'shell.nav.home', icon: 'ph:house', group: 'browse' },
  torrents: { to: '/torrents', label: 'shell.nav.torrents', icon: 'ph:files', group: 'browse' },
  upload: { to: '/upload', label: 'torrents.list.upload', icon: 'ph:upload-simple', group: 'browse' },
  bounties: { to: '/bounties', label: 'shell.nav.bounties', icon: 'ph:target', group: 'browse' },
  forum: { to: '/forum', label: 'shell.nav.forum', icon: 'ph:chats-circle', group: 'community' },
  shoutbox: { to: '/shoutbox', label: 'shoutbox.nav', icon: 'ph:chat-teardrop-dots', group: 'community' },
  rules: { to: '/rules', label: 'shell.nav.rules', icon: 'ph:scales', group: 'community' },
  messages: { to: '/messages', label: 'messages.nav', icon: 'ph:chat-circle-text', group: 'account' },
  watchlist: { to: '/watchlist', label: 'watchlist.title', icon: 'ph:bookmark-simple', group: 'account' },
  trophies: { to: '/trophies', label: 'rewards.title', icon: 'ph:trophy', group: 'account' },
  shop: { to: '/shop', label: 'shell.nav.shop', icon: 'ph:coins', group: 'account' },
  invites: { to: '/invites', label: 'shell.nav.invites', icon: 'ph:envelope-simple', group: 'account' },
  profile: { to: '/users', label: 'shell.nav.profile', icon: 'ph:user', group: 'account' },
  mod: { to: '/mod', label: 'shell.nav.mod', icon: 'ph:shield', group: 'staff' },
  admin: { to: '/admin', label: 'shell.nav.admin', icon: 'ph:gear-six', group: 'staff' },
} as const;
export type NavItemId = keyof typeof NAV_ITEMS;
export const NAV_ITEM_IDS = Object.keys(NAV_ITEMS) as [NavItemId, ...NavItemId[]];

export const NAV_GROUPS = {
  browse: 'shell.groups.browse',
  community: 'shell.groups.community',
  account: 'shell.groups.account',
  staff: 'shell.groups.staff',
} as const;
export type NavGroupId = keyof typeof NAV_GROUPS;
export const NAV_GROUP_IDS = Object.keys(NAV_GROUPS) as [NavGroupId, ...NavGroupId[]];

/** Icons offered for menu entries. Written in full so the icon scan bundles them. */
export const NAV_ICONS = [
  'ph:house', 'ph:files', 'ph:upload-simple', 'ph:target', 'ph:chats-circle', 'ph:chat-teardrop-dots',
  'ph:chat-circle-text', 'ph:trophy', 'ph:coins', 'ph:envelope-simple', 'ph:user', 'ph:shield', 'ph:gear-six',
  'ph:link', 'ph:globe', 'ph:book-open', 'ph:question', 'ph:info', 'ph:megaphone', 'ph:heart', 'ph:star',
  'ph:gift', 'ph:lightning', 'ph:fire', 'ph:film-strip', 'ph:television', 'ph:music-notes', 'ph:game-controller',
  'ph:books', 'ph:folder', 'ph:magnifying-glass', 'ph:chart-bar', 'ph:calendar', 'ph:map-pin', 'ph:scales',
  'ph:lifebuoy', 'ph:bookmark-simple', 'ph:rss', 'ph:users-three', 'ph:discord-logo', 'ph:telegram-logo', 'ph:github-logo',
] as const;

export const BAR_ITEMS = ['search', 'stats', 'freeleech', 'transfer', 'points'] as const;
export type BarItemId = (typeof BAR_ITEMS)[number];
export const ACCOUNT_ITEMS = ['shop', 'profile', 'integrations'] as const;
export type AccountItemId = (typeof ACCOUNT_ITEMS)[number];
export const NAV_POSITIONS = ['start', 'end', 'top'] as const;
export type NavPosition = (typeof NAV_POSITIONS)[number];

export const MAX_NAV_GROUPS = 10;
export const MAX_MENU_LINKS = 20;
export const MAX_BAR_LINKS = 5;
export const MAX_LABEL_LENGTH = 40;

/**
 * A page of this site ("/forum/rules") or an http(s) address. "//host" and
 * "/\host" look like paths but leave the site, so browsers' own parsing decides.
 */
export function isMenuUrl(url: string): boolean {
  try {
    if (url.startsWith('/')) {
      const base = 'https://site.invalid';
      return new URL(url, base).origin === base;
    }
    return /^https?:\/\//i.test(url) && Boolean(new URL(url).hostname);
  } catch {
    return false;
  }
}
export const isExternalUrl = (url: string) => !url.startsWith('/');

const label = z.string().trim().min(1).max(MAX_LABEL_LENGTH);
const icon = z.enum(NAV_ICONS);
const linkSchema = z.object({
  id: z.string().regex(/^link-[a-z0-9]{1,16}$/),
  label,
  icon,
  url: z.string().trim().max(500).refine(isMenuUrl),
  hidden: z.boolean().optional(),
});
export type MenuLink = z.infer<typeof linkSchema>;

const itemSchema = <T extends readonly [string, ...string[]]>(ids: T) => z.object({
  id: z.enum(ids),
  hidden: z.boolean().optional(),
  label: label.optional(),
  icon: icon.optional(),
});
const navEntry = z.union([linkSchema, itemSchema(NAV_ITEM_IDS)]);
export type NavEntry = z.infer<typeof navEntry>;
const barEntry = z.union([linkSchema, z.object({ id: z.enum(BAR_ITEMS), hidden: z.boolean().optional() })]);
export type BarEntry = z.infer<typeof barEntry>;
const accountEntry = z.union([linkSchema, z.object({ id: z.enum(ACCOUNT_ITEMS), hidden: z.boolean().optional() })]);
export type AccountEntry = z.infer<typeof accountEntry>;

export const isMenuLink = (entry: { id: string }): entry is MenuLink => entry.id.startsWith('link-');
const uniqueIds = (rows: { id: string }[]) => new Set(rows.map((row) => row.id)).size === rows.length;
const linksWithin = (max: number) => (rows: { id: string }[]) => rows.filter(isMenuLink).length <= max;

const groupSchema = z.object({
  id: z.union([z.enum(NAV_GROUP_IDS), z.string().regex(/^group-[a-z0-9]{1,16}$/)]),
  label: label.optional(),
  items: z.array(navEntry).max(NAV_ITEM_IDS.length + MAX_MENU_LINKS),
});
export type NavGroup = z.infer<typeof groupSchema>;

export const MAX_POINT_NAME = 24;
export const siteLayoutSchema = z.object({
  pointName: z.string().trim().max(MAX_POINT_NAME).optional(),
  hideAccountBalance: z.boolean().optional(),
  nav: z.object({
    position: z.enum(NAV_POSITIONS),
    /** Icons only until the member expands the menu */
    collapsed: z.boolean(),
    showVersion: z.boolean(),
    groups: z.array(groupSchema).max(MAX_NAV_GROUPS).refine(uniqueIds)
      .refine((groups) => uniqueIds(groups.flatMap((group) => group.items)))
      .refine((groups) => linksWithin(MAX_MENU_LINKS)(groups.flatMap((group) => group.items))),
  }),
  bar: z.array(barEntry).max(BAR_ITEMS.length + MAX_BAR_LINKS).refine(uniqueIds).refine(linksWithin(MAX_BAR_LINKS)),
  account: z.array(accountEntry).max(ACCOUNT_ITEMS.length + MAX_BAR_LINKS).refine(uniqueIds).refine(linksWithin(MAX_BAR_LINKS)),
});
export type SiteLayout = z.infer<typeof siteLayoutSchema>;

// Empty lists mean "as shipped": menuGroups() and friends fill in what is missing
export const DEFAULT_LAYOUT: SiteLayout = {
  nav: { position: 'start', collapsed: false, showVersion: true, groups: [] },
  bar: [],
  account: [],
};

/**
 * The saved groups, plus every built-in entry they do not mention: an entry
 * added by a later version shows up instead of being silently lost. Admin
 * cannot be hidden, or the way back to this setting would disappear.
 */
export function menuGroups(layout: SiteLayout): NavGroup[] {
  const groups: NavGroup[] = layout.nav.groups.map((group) => ({
    ...group,
    items: group.items.map((item) => (item.id === 'admin' ? { ...item, hidden: undefined } : { ...item })),
  }));
  const known = new Set(groups.flatMap((group) => group.items.map((item) => item.id)));
  for (const id of NAV_ITEM_IDS) {
    if (known.has(id)) continue;
    const home = NAV_ITEMS[id].group;
    let group = groups.find((row) => row.id === home);
    if (!group) groups.push((group = { id: home, items: [] }));
    group.items.push({ id });
  }
  return groups;
}

function withMissing<T extends { id: string }>(saved: T[], ids: readonly T['id'][]): T[] {
  return [...saved, ...ids.filter((id) => !saved.some((row) => row.id === id)).map((id) => ({ id }) as T)];
}
export function barEntries(layout: SiteLayout): BarEntry[] {
  // Existing sites keep their current header until a balance is explicitly added.
  return withMissing<BarEntry>(layout.bar, BAR_ITEMS).map(row =>
    row.id === 'points' && !layout.bar.some(entry => entry.id === row.id) ? { ...row, hidden: true } : row);
}
export const accountEntries = (layout: SiteLayout): AccountEntry[] => withMissing<AccountEntry>(layout.account, ACCOUNT_ITEMS);

/**
 * Top bar in two parts: what sits next to the search, and what is pushed to
 * the end with the account menu (everything after the search and activity).
 */
export function splitBar(entries: BarEntry[]): { main: BarEntry[]; tail: BarEntry[] } {
  const shown = entries.filter((entry) => !entry.hidden);
  const last = shown.findLastIndex((entry) => entry.id === 'search' || entry.id === 'stats');
  return { main: shown.slice(0, last + 1), tail: shown.slice(last + 1) };
}

/** Moves a menu entry into a group, at the end unless told where */
export function placeNavEntry(groups: NavGroup[], id: string, to: string, index?: number): NavGroup[] {
  const entry = groups.flatMap((group) => group.items).find((row) => row.id === id);
  if (!entry || !groups.some((group) => group.id === to)) return groups;
  return groups.map((group) => {
    const items = group.items.filter((row) => row.id !== id);
    if (group.id === to) items.splice(index ?? items.length, 0, entry);
    return { ...group, items };
  });
}

/** Moves a row right before or after another one */
export function moveNextTo<T extends { id: string }>(rows: T[], id: string, target: string, after: boolean): T[] {
  const row = rows.find((item) => item.id === id);
  const rest = rows.filter((item) => item.id !== id);
  const index = rest.findIndex((item) => item.id === target);
  if (!row || index < 0) return rows;
  rest.splice(index + (after ? 1 : 0), 0, row);
  return rest;
}
