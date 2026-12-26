import type { H3Event } from 'h3';
import { and, desc, eq, gte, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { categories, torrents as t } from '../db/schema';
import { getStatsMany } from '../redis/cache';
import { getIntegratedPluginSettings } from './integratedPlugins';
import { listSitePlugins } from './sitePlugins';
import { requireAuthSession } from './adminAuth';
import { publishedPage } from './sitePages';
import { pageSponsor, sponsorViewer } from './sponsor';
import type { SponsorAudience } from '../../shared/utils/sponsor';
import { pageLists, type ListFilter } from './pageLists';
import { previewPluginBlocks } from '../../shared/utils/sitePlugins';
import type { PageDraft, PageView } from '../../shared/utils/sitePages';

async function candidates(filter: ListFilter) {
  const rows = await db.select({
    hash: t.infoHash, name: t.name, size: t.size, poster: t.poster, banner: t.banner,
    category: categories.name, created: t.createdAt,
  }).from(t).leftJoin(categories, eq(categories.id, t.categoryId))
    .where(and(eq(t.isActive, true), eq(t.isApproved, true), isNull(t.storageHold), isNotNull(t.torrentData),
      filter.week ? gte(t.createdAt, new Date(Date.now() - 7 * 86400000)) : undefined,
      filter.uhd ? sql`${t.name} ~* '(^|[^a-z0-9])(2160p|4k)([^a-z0-9]|$)'` : undefined,
      filter.categories.length ? sql`${t.categoryId} in (
        with recursive branch(id) as (
          select jsonb_array_elements_text(${JSON.stringify(filter.categories)}::jsonb)
          union select c.id from categories c join branch b on c.parent_id = b.id
        ) select id from branch)` : undefined,
    )).orderBy(desc(t.createdAt), t.id).limit(60);
  return rows.map(row => ({ ...row, created: row.created.toISOString() }));
}

export async function pageView(page: PageDraft, viewer: SponsorAudience, preview = false): Promise<PageView> {
  const has = (types: string[]) => page.blocks.some(row => types.includes(row.type));
  const [sponsor, results, integrated, stored] = await Promise.all([
    // A missing creative must not interfere with the rest of the page.
    has(['sponsor']) ? pageSponsor(page.slug, viewer, preview).catch(() => undefined) : undefined,
    pageLists(page.blocks, candidates, getStatsMany),
    has(['quests','shoutbox']) ? getIntegratedPluginSettings().catch(() => null) : null,
    has(['polls','guides','countdown']) ? listSitePlugins()
      .then(rows => previewPluginBlocks(rows, 'member', Date.now()).blocks).catch(() => null) : null,
  ]);
  const disabled: string[] = [];
  for (const { id, type } of page.blocks) {
    if (type === 'sponsor' && !sponsor) disabled.push(id);
    if (type === 'quests' || type === 'shoutbox') {
      if (!integrated) results.failed.push(id);
      else if (!(type === 'quests' ? integrated.rewards : integrated.shoutboxEnabled)) disabled.push(id);
    }
    if (type === 'polls' || type === 'guides' || type === 'countdown') {
      if (!stored) results.failed.push(id);
      else if (!stored[type]) disabled.push(id);
    }
  }
  return { page, ...results, disabled, sponsor };
}

/** A published page for the member of this request, from its route or while it renders */
export async function readPage(event: H3Event, slug: string) {
  const { user } = await requireAuthSession(event);
  const viewer = sponsorViewer(event, user);
  return pageView(await publishedPage(slug, viewer.role, user.id), viewer);
}
