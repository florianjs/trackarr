import { z } from 'zod';

export const metrics = ['gib', 'uploads', 'ratio', 'posts', 'topics', 'days', 'bounties', 'comments', 'filters', 'night', 'bio', 'purchases', 'categories', 'avatar', 'streak', 'quest', 'price'] as const;
export type Metric = typeof metrics[number];
/** Never earned by progress: bought in the shop, or given by a quest or streak */
const granted = ['quest', 'price'] as const;
type Granted = typeof granted[number];
const isGranted = (metric: Metric): metric is Granted => (granted as readonly string[]).includes(metric);
export const trophyIconCount = 34;
export const trophySchema = z.object({
  name: z.string().trim().min(1).max(44),
  icon: z.number().int().min(1).max(trophyIconCount),
  metric: z.enum(metrics),
  secret: z.boolean().default(false),
  target: z.number().positive().max(1_000_000_000),
})
.refine(t => !(t.secret && isGranted(t.metric)))
.refine(t => !['avatar', 'quest'].includes(t.metric) || t.target === 1)
.refine(t => t.metric !== 'bio' || t.target <= 300)
.refine(t => t.metric !== 'filters' || t.target <= 30)
.refine(t => ['ratio', 'gib'].includes(t.metric) ? t.target >= 0.01 : Number.isInteger(t.target));
export type Trophy = z.infer<typeof trophySchema> & { id: string; image?: string | null };
export type Progress = Record<Exclude<Metric, Granted>, number>;

export function progressFor(trophy: Trophy, values: Progress) {
  const value = isGranted(trophy.metric) ? 0 : values[trophy.metric];
  return { value, ready: value >= trophy.target };
}

// Never send the name, artwork or unlock condition of an unearned secret.
export function memberCatalogue<T extends Trophy>(items: T[], owned: {id:string}[], progress: Progress) {
  const ids = new Set(owned.map(item => item.id));
  const hidden = items.filter(item => item.secret && !ids.has(item.id));
  return {
    hidden: hidden.length,
    discoverable: hidden.some(item => progressFor(item, progress).ready),
    items: items.filter(item => !item.secret || ids.has(item.id)).map(item => ({
      ...item, owned: ids.has(item.id), ...progressFor(item, progress),
    })),
  };
}

export function sharingRatio(uploaded: number, downloaded: number) {
  return downloaded ? uploaded / downloaded : uploaded ? null : 1;
}

// Do not unlock a ratio trophy for an empty account.
export function ratioProgress(uploaded: number, downloaded: number) {
  return downloaded ? uploaded / downloaded : 0;
}

export const trophyArt = (icon: number, image?: string | null) =>
  image && /^trophy-[a-f0-9-]{36}\.webp$/.test(image) ? '/uploads/' + image : `/images/trophies/${icon}.webp`;
export const frameColors = ['#7fde96', '#82c7ff', '#efa0da', '#fcc874', '#dcacff', '#ffd188', '#ffaca6'];
export const frameColor = (icon: number) => frameColors[Math.floor((icon - 1) / 5)];
