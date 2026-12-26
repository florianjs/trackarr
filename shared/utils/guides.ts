import { z } from 'zod';
import { APPEARANCE_LOCALES } from './appearance';

const language = z.enum(APPEARANCE_LOCALES);
export type GuideLocale = z.infer<typeof language>;
export const GUIDE_SLOTS = ['home', 'rescue'] as const;
export type GuideSlot = typeof GUIDE_SLOTS[number];

const translation = z.object({
  title: z.string().trim().max(120).optional(),
  body: z.string().trim().min(1).max(12000),
}).strict();
const article = z.object({
  fallback: language,
  translations: z.partialRecord(language, translation),
}).strict().refine(value => !!value.translations[value.fallback]);

// Stable instance keys. Neither the order of the home blocks nor a language
// change can move a rescue article into the news slot.
export const guidesSchema = z.object({
  id: z.literal('guides'),
  home: article.optional(),
  rescue: article.optional(),
}).strict().refine(value => value.home || value.rescue);
export type Guides = z.infer<typeof guidesSchema>;
export type Article = z.infer<typeof article>;

export function localArticle(article: Article, locale: string) {
  const preferred = language.safeParse(locale).data;
  const lang = preferred && article.translations[preferred] ? preferred : article.fallback;
  return { lang, ...article.translations[lang]! };
}

export interface RescueCall {
  name: string;
  hash: string;
  size: number;
  mine: boolean;
}
