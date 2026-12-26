import type { HomeBranding } from '~/utils/home';
import {
  NAV_GROUPS, NAV_ITEMS, isExternalUrl, isMenuLink, menuGroups,
  type MenuLink, type NavEntry, type NavGroupId,
} from '~~/shared/utils/siteLayout';

export interface MenuItem {
  id: string;
  to: string;
  /** Text to show: the admin's own, or the translated default */
  text: string;
  icon: string;
  exact?: boolean;
  external?: boolean;
  badge?: 'messages';
}
export interface MenuGroup {
  id: string;
  text: string;
  items: MenuItem[];
}

export function linkItem(link: MenuLink): MenuItem {
  return { id: link.id, to: link.url, text: link.label, icon: link.icon, external: isExternalUrl(link.url) };
}

/** Member menu as arranged by the admin, limited to what this member can open */
export function useSiteMenu(branding: () => HomeBranding | null | undefined, preview = false) {
  const { t } = useI18n();
  const { user } = useUserSession();
  const appearance = useAppearance();

  function allowed(id: string) {
    const site = branding();
    if (id === 'watchlist') return site?.watchlistEnabled !== false;
    if (id === 'shoutbox') return Boolean(site?.shoutboxEnabled);
    if (id === 'trophies') return site?.trophiesEnabled !== false;
    if (id === 'profile') return Boolean(user.value) || preview;
    if (id === 'mod') return Boolean(user.value?.isAdmin || user.value?.isModerator);
    if (id === 'admin') return Boolean(user.value?.isAdmin);
    return true;
  }

  function toItem(entry: NavEntry): MenuItem {
    if (isMenuLink(entry)) return linkItem(entry);
    const item = NAV_ITEMS[entry.id as keyof typeof NAV_ITEMS];
    return {
      id: entry.id,
      to: entry.id === 'profile' ? `/users/${user.value?.id ?? 'preview'}` : item.to,
      text: entry.label ?? t(item.label),
      icon: entry.icon ?? item.icon,
      exact: entry.id === 'home',
      badge: entry.id === 'messages' ? 'messages' : undefined,
    };
  }

  const groups = computed<MenuGroup[]>(() => menuGroups(appearance.value.layout)
    .map((group) => ({
      id: group.id,
      text: group.label ?? (group.id in NAV_GROUPS ? t(NAV_GROUPS[group.id as NavGroupId]) : ''),
      items: group.items.filter((entry) => !entry.hidden && allowed(entry.id)).map(toItem),
    }))
    .filter((group) => group.items.length));

  return { groups };
}
