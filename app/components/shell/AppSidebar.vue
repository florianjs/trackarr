<template>
  <!-- Mobile backdrop -->
  <div
    v-if="open"
    class="fixed inset-0 z-40 bg-scrim/50 touch-none lg:hidden"
    aria-hidden="true"
    @click="emit('close')"
  />

  <aside
    :id="preview ? 'preview-sidebar' : 'app-sidebar'"
    :data-edit="preview ? 'menu' : undefined"
    @keydown.esc.stop="emit('close')"
    class="fixed inset-y-0 z-50 w-60 flex flex-col bg-bg-secondary border-border transition-transform lg:translate-x-0 lg:rtl:translate-x-0 lg:z-30"
    :class="[
      { compact, 'admin-sidebar': admin, 'lg:hidden': position === 'top' },
      position === 'end' ? 'end-0 border-s at-end' : 'start-0 border-e',
      open ? 'translate-x-0' : ['invisible lg:visible', position === 'end' ? 'translate-x-full rtl:-translate-x-full' : '-translate-x-full rtl:translate-x-full'],
    ]"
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
        <Icon :name="compact ? 'ph:caret-right-bold' : 'ph:sidebar-simple'" :class="position === 'end' ? 'ltr:-scale-x-100' : 'rtl:-scale-x-100'" />
      </button>
      <button
        type="button"
        class="tap ms-auto p-1.5 rounded btn-ghost lg:hidden"
        :aria-label="t('shell.menu.close')"
        @click="emit('close')"
      >
        <Icon name="ph:x" class="block" />
      </button>
    </div>

    <!-- Navigation -->
    <nav class="flex-1 overflow-y-auto overscroll-contain px-2 py-3 space-y-5">
      <div v-for="group in visibleGroups" :key="group.id">
        <p v-if="group.text" class="px-2 mb-1 text-xs text-text-muted">{{ group.text }}</p>
        <ul :class="admin ? undefined : 'space-y-1.5 max-lg:[@media(pointer:coarse)]:space-y-0'">
          <li v-for="item in group.items" :key="item.id" :data-edit="preview ? 'nav:' + item.id : undefined">
            <ShellMenuLink
              :item="item"
              :data-support="admin && item.to === '/admin/support' ? '' : undefined"
              class="group relative flex items-center gap-2.5 px-2 py-1.5 rounded text-sm text-text-secondary hover:text-text-primary hover:bg-bg-hover transition-colors"
              :class="isActive(item) && 'bg-bg-hover text-text-primary font-medium'"
              :title="compact ? item.text : undefined"
              :aria-current="isActive(item) ? 'page' : undefined"
              :no-prefetch="preview"
              @click.capture="follow($event, item.to, item.text)"
            >
              <Icon
                :name="item.icon"
                class="text-base shrink-0"
                :class="isActive(item) ? 'text-text-primary' : 'text-text-muted group-hover:text-text-secondary'"
              />
              <span class="nav-name truncate">{{ item.text }}</span>
              <Icon v-if="item.external && !compact" name="ph:arrow-up-right" class="ms-auto text-xs opacity-60 rtl:-scale-x-100" aria-hidden="true" />
              <span
                v-if="item.badge === 'messages' && unread > 0"
                class="unread ms-auto num text-2xs min-w-[1.25rem] h-5 px-1.5 rounded-full bg-white text-black flex items-center justify-center"
                :aria-label="t('messages.unreadCount', { n: unread }, unread)"
              >{{ unread > 99 ? '99+' : unread }}</span>
            </ShellMenuLink>
          </li>
        </ul>
      </div>
    </nav>

    <div v-if="showVersion || admin" class="version shrink-0 px-4 py-3 border-t border-border text-xs text-text-muted num">
      v{{ appVersion }}
    </div>
  </aside>
</template>

<script setup lang="ts">
import type { NavPosition } from '~~/shared/utils/siteLayout';
import { isTrackarrMark, isTrackarrName } from '~~/shared/utils/brand';
import type { HomeBranding } from '~/utils/home';
import type { MenuGroup, MenuItem } from '~/composables/useSiteMenu';

const props = defineProps<{
  open: boolean;
  compact: boolean;
  preview?: boolean;
  branding: HomeBranding | null;
  groups: MenuGroup[];
  /** Which side of the page; 'top' keeps this menu for small screens only */
  position: NavPosition;
  showVersion: boolean;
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

const navigation = useAdminNavigation();
const admin = computed(() => !props.preview && user.value?.isAdmin && navigation.active.value);
const visibleGroups = computed<MenuGroup[]>(() => admin.value
  ? navigation.groups.value.map((group) => ({
      id: group.label,
      text: group.label && t(group.label),
      items: group.items.map(({ to, icon, label, exact }) => ({ id: to, to, icon, exact, text: t(label) })),
    }))
  : props.groups);

function isActive(item: MenuItem): boolean {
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
  .at-end.compact .collapse-nav { inset-inline:-11px auto }
  .compact .collapse-nav:hover { background:rgb(var(--hover)) }
  .compact nav { padding:14px 12px }
  .compact nav > div+div { margin-top:12px; padding-top:12px; border-top:1px solid rgb(var(--line)) }
  .compact nav a { height:42px; justify-content:center }
  .compact nav a .iconify { font-size:20px; flex:none }
  .compact .nav-name { position:absolute; clip-path:inset(50%); width:1px; overflow:hidden }
  .compact .unread { position:absolute; top:0; inset-inline-end:0; min-width:15px; height:15px; padding:0 3px; font-size:10px }
}

@media(pointer:coarse) and (max-width:1023px) { nav li a { min-height:44px } }
.admin-sidebar .brand { height:66px; padding-inline:13px }
.admin-mark { color:var(--site-tone); font-size:26px; display:flex }
.admin-label { color:var(--site-tone); background:rgb(var(--free)/.1); padding:3px 7px; border-radius:6px; font-size:12px; line-height:1.4; font-weight:600 }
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
.admin-sidebar nav li a[aria-current=page] { background:rgb(var(--free)/.11); color:var(--site-tone); font-weight:600 }
.admin-sidebar nav li a[data-support] {
  margin-top:5px; background:#10293a; color:#edfff9; font-weight:600; overflow:hidden;
}
.admin-sidebar nav li a[data-support]:hover,
.admin-sidebar nav li a[data-support][aria-current=page] { background:#134653; color:white; box-shadow:inset 0 0 0 1px #54d8bf }
.admin-sidebar nav li a[data-support] .iconify { color:#ff879d }
@media (prefers-reduced-motion:no-preference) {
  .admin-sidebar [data-support] .iconify { animation:heartbeat 1.8s ease-in-out 2 }
  .admin-sidebar [data-support]::after {
    content:''; position:absolute; inset:0; transform:translateX(-100%);
    background:linear-gradient(110deg,transparent 30%,#7efde42b,transparent 70%);
    animation:glint 1.5s ease-out .35s;
  }
}
@keyframes heartbeat { 12%,34% { transform:scale(1.22) } 0%,24%,50%,100% { transform:scale(1) } }
@keyframes glint { to { transform:translateX(100%) } }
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
