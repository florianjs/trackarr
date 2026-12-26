import { z } from 'zod';
import { PAGE_ROLES, type PageRole } from './sitePages';

export const SPONSOR_BYTES = 2 * 1024 * 1024;

// A fixed HTTPS destination. Never interpolate a member, a page or a campaign
// identifier. Display the host parsed by the browser, including punycode.
export function sponsorHost(value: string) {
  if (!/^https:\/\/[^/]/i.test(value) || /[\s\\]/.test(value)) return '';
  try {
    const url = new URL(value);
    return url.username || url.password ? '' : url.host;
  } catch { return ''; }
}

export const sponsorSchema = z.object({
  id: z.literal('sponsor'),
  title: z.string().trim().min(1).max(80),
  alt: z.string().trim().min(1).max(180),
  destination: z.string().trim().max(512).refine(value => !!sponsorHost(value)),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  exempt: z.array(z.enum(PAGE_ROLES)).max(3),
  exemptRoles: z.array(z.string().regex(/^[\w-]{1,64}$/)).max(100),
  // Only a multipart upload can supply a new asset. The slash also keeps
  // this namespace out of the flat, general-purpose /uploads route.
  media: z.string().regex(/^sponsor\/[0-9a-f]{32}\.webp$/).optional(),
}).strict().refine(row => Date.parse(row.startsAt) < Date.parse(row.endsAt));

export type Sponsor = z.infer<typeof sponsorSchema>;
export type SponsorAudience = { role: PageRole; roleId?: string | null };
export type SponsorCard = Pick<Sponsor, 'title' | 'alt' | 'endsAt'> & {
  host: string; destination?: string; image: string;
};

export function sponsorVisible(row: Sponsor, viewer: SponsorAudience, now: number) {
  return !!row.media && Date.parse(row.startsAt) <= now && now < Date.parse(row.endsAt)
    && !row.exempt.includes(viewer.role)
    && !(viewer.roleId && row.exemptRoles.includes(viewer.roleId));
}

export function sponsorCard(row: Sponsor, image: string, preview: boolean): SponsorCard {
  return {
    title: row.title, alt: row.alt, image, host: sponsorHost(row.destination), endsAt: row.endsAt,
    ...(preview ? {} : { destination: row.destination }),
  };
}
