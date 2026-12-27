export const torznabAdminTabs = [
  { id: 'config', label: 'admin.torznabConfig.title', icon: 'ph:gear' },
  { id: 'limits', label: 'admin.torznabRateLimit.title', icon: 'ph:speedometer' },
  { id: 'users', label: 'admin.torznabUsers.title', icon: 'ph:users' },
  { id: 'logs', label: 'admin.torznabLogs.title', icon: 'ph:list-bullets' },
  { id: 'blacklist', label: 'admin.torznabBlacklist.title', icon: 'ph:prohibit' },
] as const;

export const apiRestAdminTabs = [
  { id: 'config', label: 'mcp.api.title', icon: 'ph:gear' },
  { id: 'limits', label: 'mcp.api.rateLimit.label', icon: 'ph:speedometer' },
  { id: 'accounts', label: 'mcp.activity.accounts', icon: 'ph:users' },
  { id: 'logs', label: 'mcp.activity.journal', icon: 'ph:list-bullets' },
] as const;

// The sidebar, page headings and command palette share the same destinations.
export function useAdminNavigation() {
  const { t } = useI18n();
  const route = useRoute();
  const active = computed(() => /^\/admin(?:\/|$)/.test(route.path));

  function page(id: string, icon: string, key = 'admin.nav.' + id) {
    return {
      to: id === 'dashboard' ? '/admin' : '/admin/' + id,
      icon: 'ph:' + icon,
      label: id === 'trophies' ? 'rewards.title' : key + '.label',
      description: id === 'trophies' ? 'rewards.manage' : key + '.description',
      exact: true,
    };
  }
  const demo = useDemoMode();
  const groups = computed(() => [
    { label: '', items: [page('dashboard', 'squares-four-fill')] },
    { label: 'shell.groups.community', items: [
      page('users', 'users'), page('roles', 'identification-badge'), page('invites', 'envelope-simple'),
      ...(demo.value === false ? [page('shoutbox', 'chats-circle', 'shoutbox.adminNav')] : []),
    ] },
    { label: 'admin.layout.content', items: [
      ...(demo.value === false ? [page('rarity', 'lighthouse', 'rarity')] : []),
      page('reports', 'flag'), page('hnr', 'lightning'), page('categories', 'folders'), page('tags', 'tag'),
    ] },
    { label: 'admin.layout.economy', items: [
      page('bonus', 'coins', 'bonus.adminNav'), page('trophies', 'trophy'), page('quests', 'target', 'quests.nav'),
      page('payments', 'credit-card', 'payments.adminNav'),
    ] },
    { label: 'admin.layout.site', items: [
      page('settings', 'sliders-horizontal'), page('branding', 'paint-brush'),
      page('appearance', 'palette', 'appearance.nav'), page('pages', 'article', 'sitePages.nav'), page('plugins', 'puzzle-piece', 'plugins.nav'), page('integrations', 'plugs-connected', 'enrichment.nav'),
      ...(demo.value === false ? [page('federation', 'share-network', 'federation')] : []),
      page('security', 'shield-check', 'safeguards.adminNav'),
    ] },
  ]);
  const pages = computed(() => groups.value.flatMap(group => group.items));
  const current = computed(() => pages.value.find(item => route.path.replace(/\/$/, '') === item.to));

  // Also index the names of controls inside a section, e.g. "ratio" or "2FA".
  function section(id: string, label: string, icon: string, terms: string[] = []) {
    return { id, label, icon: 'ph:' + icon, terms };
  }
  const sections: Record<string, ReturnType<typeof section>[]> = {
    '/admin/settings': [
      section('registration', 'admin.registration.title', 'user-plus', ['admin.registration.minRatioLabel', 'admin.registration.starterCreditLabel', 'admin.registration.inviteOnlyLabel']),
      section('announcements', 'admin.announcements.title', 'megaphone'),
      section('freeleech', 'freeleech.admin.title', 'gift'),
    ],
    '/admin/security': [
      section('system', 'admin.system.versionTitle', 'package'),
      section('alerts', 'admin.securityAlerts.title', 'bell-ringing'),
      section('protection', 'safeguards.admin.title', 'shield-check', ['twofactor.admin.title', 'safeguards.admin.descriptions.title']),
      section('audit', 'safeguards.admin.audit.title', 'list-magnifying-glass'),
      section('emergency', 'admin.panic.title', 'lock-key', ['remotePanic.title', 'canary.admin.title']),
    ],
    '/admin/branding': [
      section('home', 'appearance.tabs.home', 'house', ['shoutbox.title']),
      section('identity', 'admin.branding.title', 'paint-brush'),
      section('footer', 'admin.footer.title', 'link'),
    ],
    '/admin/appearance': [
      section('theme', 'appearance.tabs.theme', 'palette', ['appearance.theme.colors']),
      section('layout', 'appearance.tabs.layout', 'layout', ['appearance.layout.menu', 'appearance.layout.bar', 'appearance.layout.account']),
      section('typography', 'appearance.tabs.typography', 'text-aa'),
      section('images', 'appearance.tabs.images', 'image'),
      section('profiles', 'appearance.tabs.profiles', 'user-circle', ['bonus.admin.profileCosmetics']),
      section('login', 'appearance.tabs.login', 'sign-in'),
      section('texts', 'appearance.tabs.texts', 'translate'),
    ],
    '/admin/integrations': [
      section('torznab', 'admin.nav.torznab.label', 'plugs', ['admin.torznabConfig.title', 'admin.torznabRateLimit.title', 'admin.torznabUsers.title']),
      section('metadata', 'enrichment.metadata.title', 'database', ['enrichment.tmdb.title', 'enrichment.posters', 'enrichment.banners', 'enrichment.rateLimit']),
      section('api', 'mcp.api.title', 'brackets-curly', ['mcp.api.audience.label', 'mcp.api.capabilities.label', 'mcp.api.rateLimit.label']),
      section('mcp', 'mcp.nav', 'robot', ['mcp.admin.audience.label', 'mcp.admin.capabilities.label', 'mcp.admin.rateLimit.label']),
      section('telegram', 'telegram.title', 'telegram-logo', ['telegram.channel', 'telegram.enable', 'telegram.test']),
    ],
  };
  const tabs = computed(() => sections[current.value?.to ?? ''] ?? []);
  const selected = computed(() => (tabs.value.find(item => item.id === route.query.section) ?? tabs.value[0])?.id);
  const extraTerms: Record<string,string[]> = {
    '/admin/integrations': ['enrichment.tmdb.title','enrichment.posters','enrichment.banners','enrichment.rateLimit','mcp.admin.title','admin.torznabConfig.title'],
    '/admin/users': ['admin.layout.moderators','admin.layout.admins','admin.layout.banned'],
    '/admin/roles': ['admin.layout.permissions','admin.layout.auto','admin.layout.volume'],
    '/admin/bonus': ['bonus.admin.grant','bonus.admin.types.avatar_frame','bonus.admin.types.profile_banner','bonus.admin.types.name_color'],
  };
  const destinations = computed(() => pages.value.flatMap(item => [
    { key: item.to, to: item.to, label: t(item.label), icon: item.icon, keywords: [item.description,...(extraTerms[item.to] ?? [])].map(key=>t(key)).join(' '), meta: '' },
    ...(sections[item.to] ?? []).map(tab => {
      const to = item.to + '?section=' + tab.id;
      return { key: to, to, label: t(tab.label), icon: tab.icon, meta: t(item.label),
        keywords: [tab.id, ...tab.terms.map(key => t(key)), tab.id === 'protection' ? '2FA' : ''].join(' ') };
    }),
    ...(item.to === '/admin/integrations' ? torznabAdminTabs.map(tab => {
      const to = item.to + '?section=torznab&tab=' + tab.id;
      return { key: to, to, label: t(tab.label), icon: tab.icon, meta: t('admin.nav.torznab.label'),
        keywords: ['Torznab', tab.id, t(tab.label)].join(' ') };
    }) : []),
    ...(item.to === '/admin/integrations' ? apiRestAdminTabs.map(tab => {
      const to = item.to + '?section=api&tab=' + tab.id;
      return { key: to, to, label: t(tab.label), icon: tab.icon, meta: t('mcp.api.title'),
        keywords: ['API REST', tab.id, t(tab.label)].join(' ') };
    }) : []),
  ]));
  return { active, groups, current, tabs, selected, destinations };
}
