<template>
  <nav ref="root" :data-edit="preview ? 'menu' : undefined" class="top-menu hidden lg:flex" :aria-label="t('shell.menu.label')" @keydown.esc="opened = ''">
    <NuxtLink to="/" class="brand" :aria-label="branding?.siteName?.replace(/<[^>]*>/g, '') || 'Trackarr'" :no-prefetch="preview" @click.capture="follow($event, home)">
      <TrackarrMark v-if="isTrackarrMark(branding?.siteLogo, branding?.siteLogoImage)" class="size-7 shrink-0" />
      <img v-else-if="branding?.siteLogoImage" :src="branding.siteLogoImage" alt="" class="size-7 object-contain" />
      <Icon v-else :name="branding?.siteLogo || 'ph:broadcast-bold'" class="text-xl" />
      <TrackarrName v-if="isTrackarrName(branding?.siteName, branding?.siteNameColor, branding?.siteNameBold)" />
      <span v-else :class="(branding?.siteNameBold ?? true) ? 'font-semibold' : 'font-medium'" :style="{ color: branding?.siteNameColor || '' }" v-html="branding?.siteName" />
    </NuxtLink>

    <template v-for="(group, i) in groups" :key="group.id">
      <!-- The first group stays in view, the others unfold -->
      <template v-if="i === 0 || !group.text">
        <ShellMenuLink v-for="item in group.items" :key="item.id" :item="item" class="entry" :data-edit="preview ? 'nav:' + item.id : undefined"
          :aria-current="isActive(item) ? 'page' : undefined" @click.capture="follow($event, item)">
          <Icon :name="item.icon" />{{ item.text }}
          <span v-if="item.badge && unread > 0" class="badge num" :aria-label="t('messages.unreadCount', { n: unread }, unread)">{{ unread > 99 ? '99+' : unread }}</span>
        </ShellMenuLink>
      </template>
      <div v-else class="relative">
        <button type="button" class="entry" :class="{ current: group.items.some(isActive) }" :aria-expanded="opened === group.id"
          @click="opened = opened === group.id ? '' : group.id">
          {{ group.text }}
          <span v-if="unread > 0 && group.items.some(item => item.badge)" class="badge num" :aria-label="t('messages.unreadCount', { n: unread }, unread)">{{ unread > 99 ? '99+' : unread }}</span>
          <Icon name="ph:caret-down" class="text-xs" />
        </button>
        <ul v-if="opened === group.id" class="unfolded card">
          <li v-for="item in group.items" :key="item.id" :data-edit="preview ? 'nav:' + item.id : undefined">
            <ShellMenuLink :item="item" class="entry" :aria-current="isActive(item) ? 'page' : undefined" @click.capture="follow($event, item)">
              <Icon :name="item.icon" />{{ item.text }}
            </ShellMenuLink>
          </li>
        </ul>
      </div>
    </template>
  </nav>
</template>

<script setup lang="ts">
import { onClickOutside } from '@vueuse/core';
import { isTrackarrMark, isTrackarrName } from '~~/shared/utils/brand';
import type { HomeBranding } from '~/utils/home';
import type { MenuGroup, MenuItem } from '~/composables/useSiteMenu';

const props = defineProps<{ groups: MenuGroup[]; branding: HomeBranding | null; preview?: boolean }>();
const emit = defineEmits<{ preview: [path: string, label: string] }>();
const { t } = useI18n();
const route = useRoute();
const { count: unread } = useUnreadMessages();
const root = ref<HTMLElement>();
const opened = ref('');
const home = { to: '/', text: '' };
onClickOutside(root, () => { opened.value = ''; });
watch(() => route.fullPath, () => { opened.value = ''; });

function follow(event: MouseEvent, item: { to: string; text: string }) {
  opened.value = '';
  if (!props.preview) return;
  event.preventDefault();
  emit('preview', item.to, item.text);
}
function isActive(item: MenuItem) {
  if (props.preview) return item.to === '/';
  return route.path === item.to || (!item.exact && route.path.startsWith(`${item.to}/`));
}
</script>

<style scoped>
.top-menu { position:relative; z-index:25; align-items:center; flex-wrap:wrap; gap:4px; min-height:52px; padding:6px var(--gutter); background:rgb(var(--surface)); border-bottom:1px solid rgb(var(--line)) }
.brand { display:flex; align-items:center; gap:8px; margin-inline-end:16px; font-size:17px }
.entry { display:flex; align-items:center; gap:7px; padding:7px 11px; border-radius:9px; font-size:14px; color:rgb(var(--ink-2)); white-space:nowrap }
.entry:hover { color:rgb(var(--ink)); background:rgb(var(--hover)) }
.entry[aria-current=page],.entry.current { color:var(--site-tone,rgb(var(--ink))); background:rgb(var(--free)/.13); font-weight:500 }
.badge { min-width:18px; padding:0 5px; border-radius:9px; font-size:11px; line-height:18px; text-align:center; background:rgb(var(--contrast)); color:rgb(var(--contrast-inv)) }
.unfolded { position:absolute; top:calc(100% + 6px); inset-inline-start:0; min-width:200px; padding:6px; box-shadow:0 12px 32px rgb(0 0 0/.2) }
</style>
