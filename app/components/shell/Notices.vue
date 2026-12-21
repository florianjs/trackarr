<template>
  <div v-if="data?.site || data?.channel" aria-live="polite">
    <div v-if="data.site" class="notice" :class="data.site.type">
      <Icon :name="data.site.type === 'info' ? 'ph:info' : 'ph:warning'" />
      <p>{{ data.site.message }}</p>
      <button type="button" class="btn-ghost" :aria-label="t('common.close')" @click="dismiss('site', data.site.id)"><Icon name="ph:x" /></button>
    </div>
    <div v-if="data.channel" class="notice">
      <Icon name="ph:megaphone-simple-fill" />
      <p>{{ data.channel.body }}</p>
      <NuxtLink to="/shoutbox?channel=announcements" :aria-label="data.channel.channelName">
        <span class="truncate hidden sm:block">{{ data.channel.channelName }}</span><Icon name="ph:arrow-up-right" />
      </NuxtLink>
      <button type="button" class="btn-ghost" :aria-label="t('common.close')" @click="dismiss('channel', data.channel.id)"><Icon name="ph:x" /></button>
    </div>
  </div>
</template>

<script setup lang="ts">
const emit = defineEmits<{ freeleech: [state: { active: boolean; until: string | null } | null] }>();
const { count: unread } = useUnreadMessages();
const { t } = useI18n();
const notifications = useNotificationStore();
type Notices = Awaited<ReturnType<typeof import('~~/server/api/notices.get').default>>;
const { data, error, refresh } = await useAsyncData('member-notices', usePageLoader<Notices>('/api/notices'));
async function dismiss(kind: 'site' | 'channel', id: string) {
  if (data.value) data.value = { ...data.value, [kind]: null };
  try {
    await $fetch('/api/notices', { method: 'POST', body: { kind, id } });
  } catch {
    notifications.error(t('torrents.list.failed'));
  }
  await refresh();
}
// One refresh for the whole member bar, independent of how fast the reader
// navigates. Actions in the inbox and announcements still refresh immediately.
const interval = 30_000;
let timer: ReturnType<typeof setInterval>;
let lastRefresh = 0;
function refreshVisible() {
  if (!document.hidden) {
    lastRefresh = Date.now();
    void refresh();
  }
}
function refreshIfDue() {
  if (Date.now() - lastRefresh >= interval) refreshVisible();
}
onMounted(() => {
  watch([data, error], ([current, failure]) => {
    // Never leave an indefinite freeleech banner up after a failed poll.
    emit('freeleech', failure ? null : current?.freeleech ?? null);
    if (!failure && current?.unread != null) unread.value = current.unread;
  }, { immediate: true });
  lastRefresh = Date.now();
  timer = setInterval(refreshVisible, interval);
  document.addEventListener('visibilitychange', refreshIfDue);
});
onUnmounted(() => {
  clearInterval(timer);
  document.removeEventListener('visibilitychange', refreshIfDue);
  unread.value = 0;
});
</script>

<style scoped>
.notice,.notice a,.notice button { display:flex; align-items:center; gap:10px }
.notice { --accent:var(--free); color:rgb(var(--accent)); padding:8px var(--gutter); background:rgb(var(--accent)/.09); border-bottom:1px solid rgb(var(--accent)/.2); font-size:14px }
.notice.warning { --accent:var(--leech) }
.notice.error { --accent:var(--danger) }
.notice p { color:rgb(var(--ink)); flex:1; white-space:pre-wrap; overflow-wrap:anywhere; min-width:0 }
.notice a { font-size:12px; font-weight:500; max-width:32%; gap:4px }
.notice button { width:32px; height:32px; justify-content:center; border-radius:50%; color:rgb(var(--ink-2)) }
.notice .iconify { flex:none; font-size:17px }
</style>
