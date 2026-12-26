import { SITE_PLUGINS } from '~~/shared/utils/sitePlugins';
import type { HomeBlock } from '~~/shared/utils/appearance';
import { isShelf } from '~~/shared/utils/homeOptions';

const BLOCKS: Record<Exclude<HomeBlock, 'shelf2' | 'shelf3' | 'shelf4'>, [label: string, icon: string]> = {
  guides:['plugins.guides', SITE_PLUGINS.guides.icon],
  polls:['plugins.polls', SITE_PLUGINS.polls.icon], countdown:['plugins.countdown', SITE_PLUGINS.countdown.icon],
  hero:['appearance.home.featured','projector-screen'], account:['appearance.home.hideAccount','user-circle'],
  shelf:['appearance.home.latest','film-strip'], downloads:['appearance.home.downloads','download-simple'],
  comments:['appearance.home.discussed','chats'], welcome:['admin.branding.welcomeMessage','megaphone'],
  latest:['dashboard.latest','list-bullets'], bounties:['dashboard.bounties','target'], forum:['dashboard.forum','chat-circle'],
  categories:['admin.nav.categories.label','folders'], mosaic:['admin.layout.mosaic','squares-four'],
  discovery:['admin.layout.discovery','compass'], uhd:['4K','monitor'], popular:['admin.layout.popular','trend-up'],
  online:['dashboard.online','users-three'], quests:['quests.nav.label','flag-checkered'],
  rescue:['admin.layout.rescue','lifebuoy'], shoutbox:['shoutbox.title','chat-teardrop-dots'],
};

/** Name and icon of the home blocks, for the admin pages */
export function useHomeBlocks() {
  const { t } = useI18n();
  return {
    blockLabel: (id: HomeBlock) => id === 'uhd' ? '4K'
      : id === 'shelf2' || id === 'shelf3' || id === 'shelf4' ? t('appearance.options.row', { n: id.slice(-1) }) : t(BLOCKS[id][0]),
    blockIcon: (id: HomeBlock) => 'ph:' + BLOCKS[isShelf(id) ? 'shelf' : id][1],
  };
}
