import { and, count, eq, gt, or, sql } from 'drizzle-orm';
import { db } from '../db';
import { sitePages, users } from '../db/schema';
import { getSettingFresh, SETTINGS_KEYS } from './settings';
import { homeSections, parseAppearance } from '../../shared/utils/appearance';
import { pageHeader } from '../../shared/utils/sitePages';
import type { PluginId, PluginImpact } from '../../shared/utils/sitePlugins';

/** Where members meet a plugin now, and the accounts waiting for a launch */
export async function pluginImpact(id: PluginId): Promise<PluginImpact> {
  if (id === 'launch') {
    const [row] = await db.select({ pending: count() }).from(users).where(gt(users.reservedUntil, Date.now()));
    return { home: false, pages: [], pending: row?.pending ?? 0 };
  }
  // Drafts are left out: members do not see them. A page is also affected when
  // one of its blocks is shown or hidden depending on this plugin.
  const holds = (block: object) =>
    sql`${sitePages.published}->'blocks' @> ${JSON.stringify([block])}::text::jsonb`;
  const [appearance, rows] = await Promise.all([
    getSettingFresh(SETTINGS_KEYS.APPEARANCE),
    db.select({ header: sql<unknown>`${sitePages.published} - 'blocks'` }).from(sitePages)
      .where(and(eq(sitePages.archived, false), or(holds({ type: id }), holds({ when: { plugin: { id } } }))))
      .orderBy(sitePages.id),
  ]);
  return {
    home: homeSections(parseAppearance(appearance).home).some(row => row.id === id && row.visible),
    pages: rows.flatMap(row => {
      const { success, data } = pageHeader.safeParse(row.header);
      return success ? [{ slug: data.slug, titles: data.titles, fallback: data.fallback }] : [];
    }),
  };
}
