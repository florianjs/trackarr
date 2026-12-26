<template>
  <div ref="root" class="mentions-anchor relative">
    <button type="button" class="relative p-2 rounded btn-ghost" :aria-expanded="open" aria-haspopup="true"
      :aria-label="unread ? t('mentions.unread', { count: unread }, unread) : t('mentions.title')" :title="t('mentions.title')" @click="toggle">
      <Icon :name="unread ? 'ph:bell-ringing' : 'ph:bell'" class="block text-lg" aria-hidden="true" />
      <span v-if="unread" class="absolute -top-0.5 -end-0.5 min-w-4 h-4 px-1 rounded-full bg-free text-bg-primary text-[10px] font-semibold leading-4 text-center" aria-hidden="true">
        {{ unread > 9 ? '9+' : unread }}
      </span>
    </button>
    <section v-if="open" ref="panel" class="mentions absolute end-0 top-full mt-2 card shadow-lg shadow-scrim/10 overflow-x-hidden overflow-y-auto z-50"
      :style="{ maxHeight: panelMaxHeight }" :aria-label="t('mentions.title')">
      <h2 class="px-4 py-3 border-b border-border text-sm font-medium">{{ t('mentions.title') }}</h2>
      <p v-if="failed" class="p-4 text-sm text-danger" role="alert">{{ t('mentions.failed') }}</p>
      <p v-else-if="!items" class="p-4 text-sm text-text-muted" role="status">{{ t('common.loading') }}</p>
      <p v-else-if="!items.length" class="p-4 text-sm text-text-muted">{{ t('mentions.empty') }}</p>
      <ul v-else class="divide-y divide-border">
        <li v-for="item in items" :key="item.id">
          <NuxtLink :to="item.to" :external="item.kind === 'comment'" class="block px-4 py-3 hover:bg-bg-hover/50" @click="open = false">
            <span class="flex items-center gap-2 text-sm">
              <span v-if="item.unread" class="w-2 h-2 rounded-full bg-free shrink-0"><span class="sr-only">{{ t('mentions.new') }}</span></span>
              <strong class="font-medium truncate">{{ item.author.username }}</strong>
              <span v-if="item.everyone" class="text-xs text-text-muted" dir="ltr">@all</span>
              <time class="ms-auto shrink-0 text-xs text-text-muted" :datetime="item.createdAt">{{ formatAge(item.createdAt) }}</time>
            </span>
            <span class="block mt-1 text-sm text-text-secondary line-clamp-2 break-words">{{ item.excerpt }}</span>
            <span class="flex items-center gap-1 mt-1 text-xs text-text-muted">
              <Icon :name="item.kind === 'shout' ? 'ph:chats-circle' : 'ph:chat-text'" aria-hidden="true" /><span class="truncate">{{ item.place }}</span>
            </span>
          </NuxtLink>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onClickOutside, useEventListener } from '@vueuse/core';
import { formatAge } from '~/utils/format';

type Items = Awaited<ReturnType<typeof $fetch<unknown, '/api/mentions'>>>;
const { t } = useI18n();
const unread = useUnreadMentions();
const root = ref<HTMLElement>();
const panel = ref<HTMLElement | null>(null);
const panelMaxHeight = useViewportPanelHeight(panel);
const open = ref(false);
const failed = ref(false);
const items = ref<Items>();

// Closed, left or opened again: what the older request brings back is ignored
let request = 0;
watch(open, () => { request++; }, { flush: 'sync' });
onUnmounted(() => { request++; });

async function toggle() {
  open.value = !open.value;
  if (!open.value) return;
  const current = request;
  failed.value = false;
  try {
    const latest = await $fetch('/api/mentions');
    if (current !== request) return;
    items.value = latest;
    if (!latest.some((item) => item.unread)) return;
    await $fetch('/api/mentions/read', { method: 'POST', body: { last: latest[0]!.id } });
    if (current === request) unread.value = 0;
  } catch {
    if (current === request) failed.value = !items.value;
  }
}
onClickOutside(root, () => { open.value = false; });
useEventListener('keydown', (event: KeyboardEvent) => { if (event.key === 'Escape') open.value = false; });
</script>

<style scoped>
.mentions { width:min(22rem,calc(100vw - 24px)); transition-property:none }
@media(max-width:639px) {
  .mentions-anchor { position:static }
  .mentions { inset-inline:12px; width:auto }
}
</style>
