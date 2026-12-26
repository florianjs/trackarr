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

export const pagePreview = z.object({ draft: pageSchema, role: audience }).strict();
export const pageChange = z.object({
  id: z.uuid().optional(),
  revision: z.number().int().nonnegative(),
  action: z.enum(['save','publish','unpublish','archive']),
  draft: pageSchema.optional(),
}).strict().refine(c => c.id ? c.revision > 0 : c.revision === 0)
  .refine(c => c.action === 'save' || c.action === 'publish' ? !!c.draft : !!c.id && !c.draft)
  .refine(c => c.action !== 'publish' || !!c.draft?.blocks.length);

export type PageRole = typeof PAGE_ROLES[number];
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
