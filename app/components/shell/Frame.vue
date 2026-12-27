<template>
  <ShellAppSidebar
    :open="sidebarOpen" :compact="compact" @toggle="compact = !compact" :branding="branding" :preview="preview"
    :groups="groups" :position="position" :show-version="layout.nav.showVersion"
    @close="sidebarOpen = false" @preview="(path, label) => emit('preview', path, label)"
  />

  <div class="app-content min-h-screen flex flex-col" :class="offset" :style="{ '--bar-bottom': barBottom }">
    <img v-if="!admin && appearance.images.headerBanner" :src="appearance.images.headerBanner" alt=""
      class="site-banner block w-full shrink-0 aspect-[4/1] max-h-[200px] object-cover" fetchpriority="high" />
    <ShellTopMenu v-if="position === 'top'" :groups="groups" :branding="branding" :preview="preview"
      @preview="(path, label) => emit('preview', path, label)" />
    <header
      ref="header"
      :data-edit="preview ? 'bar' : undefined"
      class="app-bar sticky top-0 z-20 h-14 shrink-0 flex items-center gap-3 px-4 sm:px-6 border-b border-border bg-bg-primary/90 backdrop-blur"
      :class="admin ? 'admin-bar' : ['member-bar', resolveHeader(home)]"
    >
      <button
        type="button"
        class="tap p-1.5 -ms-1.5 rounded btn-ghost lg:hidden"
        :aria-label="t('shell.menu.open')"
        :aria-controls="preview ? 'preview-sidebar' : 'app-sidebar'"
        :aria-expanded="sidebarOpen"
        @click="sidebarOpen = true"
      >
        <Icon name="ph:list" class="block text-lg" />
      </button>

      <NuxtLink v-if="admin" to="/admin" class="flex items-center gap-2 font-semibold text-base xl:me-5">
        <Icon name="ph:shield-check-fill" class="lg:hidden text-xl text-free" />
        <span class="hidden sm:inline">{{ t('admin.layout.title') }}</span>
        <span class="sm:hidden">{{ t('common.admin') }}</span>
      </NuxtLink>

      <template v-for="entry in bar.main" :key="entry.id">
      <!-- Search opens the command palette (⌘K or /) -->
      <button
        v-if="entry.id === 'search'"
        type="button"
        :aria-label="t('shell.search.trigger')"
        class="compact-search flex-1 min-w-0 max-w-md flex items-center gap-2.5 h-9 px-3 rounded border border-border bg-bg-secondary text-sm text-text-muted hover:border-border-hover transition-colors"
        @click="emit('search')"
      >
        <Icon name="ph:magnifying-glass" aria-hidden="true" />
        <span class="truncate">
          <span class="sm:hidden">{{ t('shell.search.trigger') }}</span>
          <span class="hidden sm:inline">{{ t(admin ? 'admin.layout.search' : 'shell.search.placeholder') }}</span>
        </span>
        <kbd class="hidden md:block ms-auto text-2xs num border border-border rounded px-1.5 py-0.5">{{ shortcut }}</kbd>
      </button>

      <HomeSiteStats v-else-if="entry.id === 'stats'" />
      <ShellBarLink v-else-if="isMenuLink(entry)" :link="entry" @click.capture="follow($event, entry)" />
      <ShellBalance v-else-if="entry.id === 'points'" :amount="preview ? 1250 : points"
            @click.capture="follow($event, { url: '/shop', label: t('shell.nav.shop') })" />
      <slot v-else :name="entry.id" />
      </template>

      <NuxtLink v-if="admin" to="/" :aria-label="t('admin.layout.visit')" class="ms-auto flex items-center gap-2 text-text-secondary hover:text-text-primary py-2">
        <span class="hidden sm:inline">{{ t('admin.layout.visit') }}</span><Icon name="ph:arrow-up-right" class="text-base rtl:-scale-x-100" />
      </NuxtLink>
      <div class="bar-tail flex items-center gap-2 sm:gap-4" :class="admin ? 'sm:ms-2 sm:border-s sm:border-border sm:ps-4' : 'ms-auto'">
        <template v-for="entry in bar.tail" :key="entry.id">
          <ShellBarLink v-if="isMenuLink(entry)" :link="entry" @click.capture="follow($event, entry)" />
          <ShellBalance v-else-if="entry.id === 'points'" :amount="preview ? 1250 : points"
            @click.capture="follow($event, { url: '/shop', label: t('shell.nav.shop') })" />
          <slot v-else :name="entry.id" />
        </template>
        <div v-if="$slots.account" class="bar-account flex shrink-0 items-center gap-2 sm:gap-4">
          <slot name="account" />
        </div>
      </div>
    </header>
    <slot />
  </div>
</template>

<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core';
import { resolveHeader, type HomeSettings } from '~~/shared/utils/appearance';
import { barEntries, isMenuLink, splitBar, type MenuLink } from '~~/shared/utils/siteLayout';
import type { HomeBranding } from '~/utils/home';

const props = defineProps<{
  home: HomeSettings;
  branding: HomeBranding | null;
  points?: number | null;
  preview?: boolean;
}>();
const emit = defineEmits<{ search: []; preview: [path: string, label: string] }>();
const { t } = useI18n();
const route = useRoute();
const navigation = useAdminNavigation();
const admin = computed(() => !props.preview && navigation.active.value);

const appearance = useAppearance();
const layout = computed(() => appearance.value.layout);
// The admin area keeps its own fixed shell, whatever happens to the member one
const position = computed(() => (admin.value ? 'start' : layout.value.nav.position));
const bar = computed(() => (admin.value ? splitBar([{ id: 'search' }]) : splitBar(barEntries(layout.value))));
const { groups } = useSiteMenu(() => props.branding, props.preview);
const offset = computed(() => {
  if (position.value === 'top') return '';
  if (position.value === 'end') return compact.value ? 'lg:pe-[72px]' : 'lg:pe-60';
  return compact.value ? 'lg:ps-[72px]' : 'lg:ps-60';
});
function follow(event: MouseEvent, link: Pick<MenuLink, 'url' | 'label'>) {
  if (!props.preview) return;
  event.preventDefault();
  emit('preview', link.url, link.label);
}

const compact = props.preview ? ref(layout.value.nav.collapsed) : useCookie<boolean>('trackarr_compact_menu', {
  default: () => layout.value.nav.collapsed, sameSite: 'lax', maxAge: 31536000,
});
if (props.preview) watch(() => layout.value.nav.collapsed, (value) => (compact.value = value));
const sidebarOpen = ref(false);
watch(() => route.fullPath, () => (sidebarOpen.value = false));

// The bar grows when its entries wrap: what sticks below it follows
const header = ref<HTMLElement | null>(null);
const barBottom = ref<string>();
useResizeObserver(header, () => {
  if (header.value) barBottom.value = (parseFloat(getComputedStyle(header.value).top) || 0) + header.value.offsetHeight + 'px';
}, { box: 'border-box' });

const shortcut = ref('Ctrl K');
onMounted(() => {
  if (/Mac|iPhone|iPad/.test(navigator.platform)) shortcut.value = '⌘K';
});
</script>

<style scoped>
.member-bar {
  height:auto;
  min-height:56px;
  padding-block:8px;
  flex-wrap:wrap;
  row-gap:6px;
}
/* Let configured entries wrap individually while the account controls stay together. */
.member-bar .bar-tail { display:contents }
.member-bar .bar-account { margin-inline-start:auto }
.member-bar .compact-search { min-width:4.5rem }
@media(min-width:768px) {
  .member-bar .compact-search { min-width:7rem }
}
@media(min-width:1200px) {
  .compact-search { flex:0 1 clamp(185px,24vw,448px) }
}
@media(max-width:1199px) {
  .app-bar :deep(.site-stats) { flex:0 0 36px; margin-inline-start:auto }
}

.app-bar.solid {
  background:rgb(var(--surface));
  backdrop-filter:none;
}
.app-bar.glass, .app-bar.floating {
  background:rgb(var(--bg) / .77);
  backdrop-filter:blur(24px) saturate(135%);
  border-color:rgb(var(--ink) / .12);
}
.app-bar.floating {
  top:12px;
  margin:12px var(--gutter) 0;
  border-width:1px;
  border-radius:18px;
  box-shadow:0 6px 24px rgb(0 0 0 / .1), inset 0 1px rgb(255 255 255 / .08);
}
.app-bar.glass > button:last-of-type, .app-bar.floating > button:last-of-type {
  border-radius:24px;
  background:rgb(var(--surface) / .68);
}
.app-bar.admin-bar { height:66px; padding-inline:var(--gutter); background:rgb(var(--surface)/.96) }
.app-bar.admin-bar .compact-search { flex:1 1 420px; max-width:420px; border-radius:10px; height:38px; color:rgb(var(--ink-2)) }
.admin-bar > a { flex:none }
@media(max-width:639px) { .app-bar.admin-bar { padding-inline:14px; gap:10px; height:58px } }
@media(max-width:440px) {
  .app-bar:has(.balance) { gap:8px; padding-inline:12px }
  .app-bar:has(.balance) .compact-search { flex:0 0 36px; min-width:36px; padding:0; justify-content:center }
  .app-bar:has(.balance) .compact-search span { display:none }
  .app-bar:has(.balance) .compact-search :deep(.iconify) { display:block; font-size:17px }
}
</style>
