import { eq, sql } from 'drizzle-orm';
import type { H3Event } from 'h3';
import { db } from '../db';
import { sitePlugins, uploads } from '../db/schema';
import { sponsorCard, sponsorSchema, sponsorVisible, type SponsorAudience } from '../../shared/utils/sponsor';
import { pageRole } from '../../shared/utils/sitePages';
import type { AuthUserState } from './adminAuth';

export function sponsorViewer(event: H3Event, user: Parameters<typeof pageRole>[0]): SponsorAudience {
  // requireAuthSession refreshes both the effective staff flags and custom role.
  return { role: pageRole(user), roleId: (event.context.authUser as AuthUserState).roleId };
}

async function currentSponsor(withImage: boolean) {
  const [row] = await db.select({
    enabled: sitePlugins.enabled, revision: sitePlugins.revision, config: sitePlugins.config,
    ...(withImage ? { data: uploads.data } : {}),
  }).from(sitePlugins)
    .innerJoin(uploads, sql`${uploads.name} = (${sitePlugins.config}->>'media')`)
    .where(eq(sitePlugins.id, 'sponsor'));
  const config = sponsorSchema.safeParse(row?.config);
  if (!row || !config.success || !config.data.media) return;
  return { ...row, config: config.data };
}

export async function pageSponsor(slug: string, viewer: SponsorAudience, preview: boolean) {
  const row = await currentSponsor(false);
  if (!row?.enabled || !sponsorVisible(row.config, viewer, Date.now())) return;
  const path = preview ? '/api/admin/plugins/sponsor' : '/api/pages/' + slug + '/sponsor';
  return sponsorCard(row.config, path + '?v=' + row.revision, preview);
}

// Only the authenticated admin preview route may read the creative off schedule.
export async function sponsorImage(event: H3Event, viewer: SponsorAudience | 'admin-preview') {
  const row = await currentSponsor(true);
  if (!row?.data || getQuery(event).v !== String(row.revision)
    || (viewer !== 'admin-preview' && (!row.enabled || !sponsorVisible(row.config, viewer, Date.now())))) {
    throw createError({ statusCode: 404 });
  }
  setHeader(event, 'X-Content-Type-Options', 'nosniff');
  setHeader(event, 'Content-Type', 'image/webp');
  setHeader(event, 'Content-Security-Policy', "default-src 'none'; sandbox");
  setHeader(event, 'Cross-Origin-Resource-Policy', 'same-origin');
  return row.data;
}
