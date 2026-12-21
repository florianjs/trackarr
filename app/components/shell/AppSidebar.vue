<template>
  <!-- Mobile backdrop -->
  <div
    v-if="open"
    class="fixed inset-0 z-40 bg-scrim/50 lg:hidden"
    aria-hidden="true"
    @click="emit('close')"
  />

  <aside
    :id="preview ? 'preview-sidebar' : 'app-sidebar'"
    @keydown.esc.stop="emit('close')"
    class="fixed inset-y-0 start-0 z-50 w-60 flex flex-col bg-bg-secondary border-e border-border transition-transform lg:translate-x-0 lg:rtl:translate-x-0 lg:z-30"
    :class="[{ compact, 'admin-sidebar': admin }, open ? 'translate-x-0' : '-translate-x-full rtl:translate-x-full invisible lg:visible']"
    :aria-label="t('shell.menu.label')"
  >
    <!-- Brand -->
    <div class="brand h-14 shrink-0 flex items-center gap-2.5 px-4 border-b border-border">
      <NuxtLink to="/" :aria-label="branding?.siteName || 'Trackarr'" :no-prefetch="preview" class="flex items-center gap-2 min-w-0" @click.capture="follow($event, '/', 'shell.nav.home')">
        <TrackarrMark v-if="defaultMark" class="size-8 shrink-0" />
        <span
          v-else-if="!admin"
          class="w-7 h-7 shrink-0 rounded flex items-center justify-center overflow-hidden"
          :class="branding?.siteLogoImage ? 'bg-paper' : 'bg-white'"
        >
          <img
            v-if="branding?.siteLogoImage"
            :src="branding.siteLogoImage"
            alt=""
            class="w-full h-full object-contain"
          />
          <Icon v-else :name="branding?.siteLogo || 'ph:broadcast-bold'" class="text-black text-base" />
        </span>
        <span v-else class="admin-mark"><Icon name="ph:shield-check-fill" /></span>
        <TrackarrName v-if="defaultMark && isTrackarrName(branding?.siteName, branding?.siteNameColor, branding?.siteNameBold)" class="brand-name" />
        <span v-else
          class="brand-name text-sm truncate"
          :class="(branding?.siteNameBold ?? true) ? 'font-semibold' : 'font-medium'"
          :style="{ color: branding?.siteNameColor || '' }"
          v-html="branding?.siteName"
        />
        <span v-if="admin" class="admin-label">{{ t('common.admin') }}</span>
      </NuxtLink>
      <button type="button" class="collapse-nav hidden lg:grid place-items-center btn-ghost shrink-0"
        :aria-expanded="!compact" :aria-label="toggleLabel" :title="toggleLabel" @click="emit('toggle')">
        <Icon :name="compact ? 'ph:caret-right-bold' : 'ph:sidebar-simple'" class="rtl:-scale-x-100" />
      </button>
      <button
        type="button"
        class="ms-auto p-1.5 rounded btn-ghost lg:hidden"
        :aria-label="t('shell.menu.close')"
        @click="emit('close')"
      >
        <Icon name="ph:x" class="block" />
      </button>
    </div>

    <!-- Navigation -->
    <nav class="flex-1 overflow-y-auto px-2 py-3 space-y-5">
      <div v-for="group in visibleGroups" :key="group.label">
        <p v-if="group.label" class="px-2 mb-1 text-xs text-text-muted">{{ t(group.label) }}</p>
        <ul :class="admin ? undefined : 'space-y-1.5'">
          <li v-for="item in group.items" :key="item.to">
            <NuxtLink
              :to="item.to"
              class="group relative flex items-center gap-2.5 px-2 py-1.5 rounded text-sm text-text-secondary hover:text-text-primary hover:bg-bg-hover transition-colors"
              :class="isActive(item) && 'bg-bg-hover text-text-primary font-medium'"
              :title="compact ? t(item.label) : undefined"
              :aria-current="isActive(item) ? 'page' : undefined"
              prefetch-on="interaction"
              :no-prefetch="preview"
              @click.capture="follow($event, item.to, item.label)"
            >
              <Icon
                :name="item.icon"
                class="text-base shrink-0"
                :class="isActive(item) ? 'text-text-primary' : 'text-text-muted group-hover:text-text-secondary'"
              />
              <span class="nav-name truncate">{{ t(item.label) }}</span>
              <span
                v-if="item.badge === 'messages' && unread > 0"
                class="unread ms-auto num text-2xs min-w-[1.25rem] h-5 px-1.5 rounded-full bg-white text-black flex items-center justify-center"
                :aria-label="t('messages.unreadCount', { n: unread }, unread)"
              >{{ unread > 99 ? '99+' : unread }}</span>
            </NuxtLink>
          </li>
        </ul>
      </div>
    </nav>

    <div class="version shrink-0 px-4 py-3 border-t border-border text-xs text-text-muted num">
      v{{ appVersion }}
    </div>
  </aside>
</template>

<script setup lang="ts">
import { isTrackarrMark, isTrackarrName } from '~~/shared/utils/brand';
import type { HomeBranding } from '~/utils/home';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  exact?: boolean;
  badge?: 'messages';
}
interface NavGroup {
  label: string;
  items: NavItem[];
  staff?: 'mod' | 'admin';
}

const props = defineProps<{
  open: boolean;
  compact: boolean;
  preview?: boolean;
  branding: HomeBranding | null;
}>();
const defaultMark = computed(() => isTrackarrMark(props.branding?.siteLogo, props.branding?.siteLogoImage));
const emit = defineEmits<{ toggle: []; close: []; preview: [path: string, label: string] }>();

function follow(event: MouseEvent, path: string, label: string) {
  if (props.preview) {
    event.preventDefault();
    emit('preview', path, label);
  }
  emit('close');
}

const { t } = useI18n();
const toggleLabel = computed(() => props.compact ? t('shell.menu.expand') : t('shell.menu.collapse'));
const route = useRoute();
const { user } = useUserSession();
const appVersion = useRuntimeConfig().public.appVersion;
const { count: unread } = useUnreadMessages();

const groups = computed<NavGroup[]>(() => [
  {
    label: 'shell.groups.browse',
    items: [
      { to: '/', label: 'shell.nav.home', icon: 'ph:house', exact: true },
      { to: '/torrents', label: 'shell.nav.torrents', icon: 'ph:files' },
      { to: '/upload', label: 'torrents.list.upload', icon: 'ph:upload-simple' },
      { to: '/bounties', label: 'shell.nav.bounties', icon: 'ph:target' },
    ],
  },
  {
    label: 'shell.groups.community',
    items: [
      { to: '/forum', label: 'shell.nav.forum', icon: 'ph:chats-circle' },
      ...(props.branding?.shoutboxEnabled
        ? [{ to: '/shoutbox', label: 'shoutbox.nav', icon: 'ph:chat-teardrop-dots' }]
        : []),
    ],
  },
  {
    label: 'shell.groups.account',
    items: [
      { to: '/messages', label: 'messages.nav', icon: 'ph:chat-circle-text', badge: 'messages' },
      ...(props.branding?.trophiesEnabled === false ? [] : [{ to: '/trophies', label: 'rewards.title', icon: 'ph:trophy' }]),
      { to: '/shop', label: 'shell.nav.shop', icon: 'ph:coins' },
      { to: '/invites', label: 'shell.nav.invites', icon: 'ph:envelope-simple' },
      ...(user.value || props.preview ? [{ to: `/users/${user.value?.id ?? "preview"}`, label: 'shell.nav.profile', icon: 'ph:user' }] : []),
    ],
  },
  {
    label: 'shell.groups.staff',
    staff: 'mod',
    items: [
      { to: '/mod', label: 'shell.nav.mod', icon: 'ph:shield' },
      ...(user.value?.isAdmin ? [{ to: '/admin', label: 'shell.nav.admin', icon: 'ph:gear-six' }] : []),
    ],
  },
]);

const navigation = useAdminNavigation();
const admin = computed(() => !props.preview && user.value?.isAdmin && navigation.active.value);
const visibleGroups = computed<NavGroup[]>(() =>
  admin.value ? navigation.groups.value : groups.value.filter(
    (g) => !g.staff || user.value?.isAdmin || user.value?.isModerator
  )
);

function isActive(item: NavItem): boolean {
  if (props.preview) return item.to === '/';
  return item.exact ? route.path === item.to : route.path === item.to || route.path.startsWith(`${item.to}/`);
}
</script>

<style scoped>
.collapse-nav { margin-inline-start:auto; width:30px; height:30px; border-radius:8px; color:rgb(var(--ink-2)); font-size:18px }
@media(min-width:1024px) {
  .compact { width:72px }
  .compact .brand { justify-content:center; padding:0 }
  .compact .brand-name,.compact .version,.compact nav p { display:none }
  .compact .collapse-nav {
    position:absolute; inset-inline-end:-11px; top:17px; width:22px; height:22px; border-radius:50%;
    color:var(--site-tone,rgb(var(--ink))); font-size:11px; background:rgb(var(--surface)); border:1px solid rgb(var(--line-strong))
  }
  .compact .collapse-nav:hover { background:rgb(var(--hover)) }
  .compact nav { padding:14px 12px }
  .compact nav > div+div { margin-top:12px; padding-top:12px; border-top:1px solid rgb(var(--line)) }
  .compact nav a { height:42px; justify-content:center }
  .compact nav a .iconify { font-size:20px; flex:none }
  .compact .nav-name { position:absolute; clip-path:inset(50%); width:1px; overflow:hidden }
  .compact .unread { position:absolute; top:0; inset-inline-end:0; min-width:15px; height:15px; padding:0 3px; font-size:10px }
}

.admin-sidebar .brand { height:66px; padding-inline:13px }
.admin-mark { color:var(--site-tone); font-size:26px; display:flex }
.admin-label { color:var(--site-tone); background:rgb(var(--free)/.14); padding:3px 7px; border-radius:6px; font-size:12px; line-height:1.4; font-weight:600 }
@media(min-width:1024px) { .compact .admin-label { display:none } }

.brand .brand-name.trackarr-name { font-size:21px }
.admin-sidebar .brand-name:not(.trackarr-name) { font:700 15px var(--display); letter-spacing:.015em }
.admin-sidebar:not(.compact) nav { padding:16px 13px }
.admin-sidebar nav > div+div { margin-top:18px }
.admin-sidebar nav p { margin:0 12px 6px; padding:0; color:rgb(var(--ink-3)); font-size:12px; font-weight:600 }
.admin-sidebar nav li+li { margin-top:2px }
.admin-sidebar nav li a { padding:8px 12px; gap:12px; border-radius:9px; color:rgb(var(--ink-2)); line-height:20px; font-weight:500 }
.admin-sidebar nav li a:hover { color:rgb(var(--ink)) }
.admin-sidebar nav li a .iconify { font-size:19px; color:inherit }
.admin-sidebar nav li a[aria-current=page] { background:rgb(var(--free)/.16); color:var(--site-tone); font-weight:600 }
.admin-sidebar .version { padding-block:8px }
@media(min-width:1024px) and (max-height:920px) {
  .admin-sidebar nav > div+div { margin-top:12px }
  .admin-sidebar nav li a { padding-block:5px }
  .admin-sidebar nav p { margin-bottom:4px }
}
@media(min-width:1024px) {
  .admin-sidebar.compact nav li a { height:36px }
}
</style>
