import { NAV_ITEMS, menuGroups } from '~~/shared/utils/siteLayout';
import { pageText } from '~~/shared/utils/sitePages';
import type { PluginId, PluginImpact } from '~~/shared/utils/sitePlugins';

/** Reads what a change affects just before the admin confirms it. */
export function usePluginImpact() {
  const { t, locale } = useI18n();
  const appearance = useAppearance();
  const read = (id: PluginId) => $fetch<PluginImpact>('/api/admin/plugins/impact', { query: { id } }).catch(() => null);

  /** The question, followed by the places or accounts concerned. Turning a
   * plugin off must stay possible when they cannot be read. */
  async function describe(id: PluginId, question: string) {
    const impact = await read(id);
    if (!impact) return question + '\n\n' + t('plugins.impactUnknown');
    if (impact.pending !== undefined) return question + '\n\n' + t('plugins.pending', { count: impact.pending });
    const places = impact.pages.map(page => pageText(page.titles, page.fallback, locale.value) || '/p/' + page.slug);
    if (impact.home) places.unshift(t('shell.nav.home'));
    if (id === 'shoutbox' || id === 'watchlist') {
      const entry = menuGroups(appearance.value.layout).flatMap(group => group.items).find(item => item.id === id);
      if (entry && !entry.hidden) places.push(t('plugins.menuEntry', { name: entry.label ?? t(NAV_ITEMS[id].label) }));
    }
    return places.length ? question + '\n\n' + t('plugins.affected', { places: places.join(', ') }) : question;
  }
  return { read, describe };
}
