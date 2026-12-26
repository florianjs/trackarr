import type { SponsorCard } from './sponsor';
import { z } from 'zod';
import { APPEARANCE_LOCALES } from './appearance';
import { cleanOptions, type StoredOptions } from './homeOptions';
import { SCENES } from './scenes';

export const PAGE_ROLES = ['member', 'staff', 'admin'] as const;
export const PAGE_TYPES = ['releases', 'text', 'polls', 'countdown', 'guides', 'quests', 'shoutbox', 'online', 'sponsor'] as const;
export const PAGE_ORDERS = ['recent', 'popular', 'rare'] as const;
export const PAGE_LIMIT = 12;
const language = z.enum(APPEARANCE_LOCALES);
const audience = z.enum(PAGE_ROLES);
const translated = (length: number) => z.partialRecord(language, z.string().trim().max(length));
export const pageSlug = z.string().trim().max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

// Member-facing tools an admin can test for. Kept here because the plugin
// registry already depends on this file.
export const CONDITION_PLUGINS = ['shoutbox', 'quests', 'watchlist', 'polls', 'countdown', 'guides', 'sponsor'] as const;
export type ConditionPlugin = typeof CONDITION_PLUGINS[number];
// Every condition set here must match. No condition means no restriction.
export const blockConditions = z.object({
  role: audience.optional(),
  age: z.object({ op: z.enum(['under', 'from']), days: z.number().int().min(1).max(3650) }).strict().optional(),
  ratio: z.object({ op: z.enum(['under', 'from']), value: z.number().min(0).max(1000) }).strict().optional(),
  plugin: z.object({ id: z.enum(CONDITION_PLUGINS), on: z.boolean() }).strict().optional(),
  from: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
}).strict().refine(c => !c.from || !c.until || Date.parse(c.from) < Date.parse(c.until));
const blockSchema = z.object({
  id: z.uuid(),
  type: z.enum(PAGE_TYPES),
  half: z.boolean(),
  screens: z.enum(['all','computer','phone']),
  titles: translated(80),
  text: translated(1400).optional(),
  options: z.record(z.string(), z.unknown()).optional(),
  order: z.enum(PAGE_ORDERS).optional(),
  week: z.boolean().optional(),
  uhd: z.boolean().optional(),
  grid: z.boolean().optional(),
  when: blockConditions.optional(),
}).strict().transform(({ options, text, order, week, uhd, grid, ...block }) => ({
  ...block,
  text: block.type === 'text' ? text : undefined,
  ...(block.type === 'releases' ? { options: cleanOptions('latest', options), order, week, uhd, grid } : {}),
}));

export const pageHeader = z.object({
  slug: pageSlug,
  titles: translated(80),
  labels: translated(36),
  fallback: language,
  menu: z.boolean(),
  audience,
});
export const pageSchema = pageHeader.extend({
  scene: z.enum(SCENES).optional(),
  blocks: z.array(blockSchema).max(PAGE_LIMIT),
}).strict().refine(p => !!p.titles[p.fallback] && p.blocks.every(b =>
  b.type !== 'text' || !!b.text?.[p.fallback]
)).refine(p => new Set(p.blocks.map(b => b.id)).size === p.blocks.length)
  .refine(p => {
    const single = p.blocks.filter(b => b.type !== 'releases' && b.type !== 'text');
    return new Set(single.map(b => b.type)).size === single.length;
  });

// Age and ratio come from a sample member that the admin describes.
export const pagePreview = z.object({
  draft: pageSchema, role: audience,
  member: z.object({ days: z.number().int().min(0).max(36500), ratio: z.number().min(0).max(1e6).nullable() }).strict().optional(),
}).strict();
export const pageChange = z.object({
  id: z.uuid().optional(),
  revision: z.number().int().nonnegative(),
  action: z.enum(['save','publish','unpublish','archive']),
  draft: pageSchema.optional(),
}).strict().refine(c => c.id ? c.revision > 0 : c.revision === 0)
  .refine(c => c.action === 'save' || c.action === 'publish' ? !!c.draft : !!c.id && !c.draft)
  .refine(c => c.action !== 'publish' || !!c.draft?.blocks.length);

export type PageRole = typeof PAGE_ROLES[number];
export type BlockConditions = z.output<typeof blockConditions>;
export type HiddenReason = 'role' | 'age' | 'ratio' | 'plugin' | 'schedule';
export type ConditionViewer = {
  role: PageRole;
  // Missing when it could not be read: the condition then hides the block.
  member?: { days: number; ratio: number | null };
  plugins?: ReadonlySet<ConditionPlugin>;
};
export type PageLanguage = typeof APPEARANCE_LOCALES[number];
export type PageBlock = Omit<z.output<typeof blockSchema>, 'text' | 'options'> & {
  text?: Partial<Record<PageLanguage, string>>;
  options?: StoredOptions;
};
export type PageDraft = Omit<z.output<typeof pageSchema>, 'blocks'> & { blocks: PageBlock[] };
export type PageLink = z.output<typeof pageHeader> & { id: string };
export type PageEdit = { id: string; revision: number; draft: PageDraft; liveSlug: string | null };
export type PageChange = z.output<typeof pageChange>;
export type PageRelease = {
  hash: string; name: string; size: number; created: string; category: string | null;
  poster: string | null; banner: string | null; seeders: number; leechers: number;
};
export type PageView = {
  page: PageDraft;
  lists: Record<string, PageRelease[]>;
  sponsor?: SponsorCard;
  failed: string[];
  disabled: string[];
  // Admin preview only: why a block is left out for this audience.
  hidden?: Record<string, HiddenReason[]>;
};

export function pageText(values: PageDraft['titles'] | undefined, fallback: PageLanguage, locale: string) {
  const preferred = language.safeParse(locale).data;
  return (preferred && values?.[preferred]) || values?.[fallback] || '';
}
export function pageAllowed(required: PageRole, viewer: PageRole) {
  return PAGE_ROLES.indexOf(viewer) >= PAGE_ROLES.indexOf(required);
}
export function pageRole(user: { isAdmin?: boolean; isModerator?: boolean }): PageRole {
  return user.isAdmin ? 'admin' : user.isModerator ? 'staff' : 'member';
}
export function pageLinkText(link: PageLink, locale: string) {
  return pageText(link.labels, link.fallback, locale) || pageText(link.titles, link.fallback, locale);
}

/** Upload to download ratio, or null for a member who downloaded nothing. */
export function conditionRatio(uploaded: number, downloaded: number) {
  return downloaded > 0 ? uploaded / downloaded : null;
}
/**
 * The conditions that do not match, so an empty list means visible. Bounds:
 * "from" includes its value and "under" excludes it, `from` is the first
 * visible instant and `until` the first hidden one. Without any download there
 * is no ratio to repair: never "under", always "from".
 */
export function hiddenBy(when: BlockConditions | undefined, viewer: ConditionViewer, now: number): HiddenReason[] {
  if (!when) return [];
  const reasons: HiddenReason[] = [];
  const compare = (op: 'under' | 'from', value: number, bound: number) => op === 'under' ? value < bound : value >= bound;
  if (when.role && !pageAllowed(when.role, viewer.role)) reasons.push('role');
  if (when.age && !(viewer.member && compare(when.age.op, viewer.member.days, when.age.days))) reasons.push('age');
  if (when.ratio && !(viewer.member && compare(when.ratio.op, viewer.member.ratio ?? Infinity, when.ratio.value))) reasons.push('ratio');
  if (when.plugin && viewer.plugins?.has(when.plugin.id) !== when.plugin.on) reasons.push('plugin');
  if ((when.from && now < Date.parse(when.from)) || (when.until && now >= Date.parse(when.until))) reasons.push('schedule');
  return reasons;
}
