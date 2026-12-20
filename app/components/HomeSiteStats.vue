<template>
  <div v-if="compact" class="site-stats">
    <button type="button" class="toggle" :aria-label="t('dashboard.site.title')" :aria-expanded="expanded"
      @click="expanded = !expanded">
      <Icon name="ph:chart-bar-bold" />
    </button>
    <dl class="summary" :class="{ expanded }" :aria-label="t('dashboard.site.title')">
      <div v-for="item in items" :key="item.key" class="metric" :title="item.label + ' · ' + item.value">
        <Icon :name="item.icon" aria-hidden="true" />
        <dt class="caption truncate">{{ item.label }}</dt>
        <dd class="num truncate">{{ item.value }}</dd>
      </div>
    </dl>
  </div>
  <section v-else :aria-label="t('dashboard.site.title')">
    <h2 class="text-xs text-text-muted mb-2">{{ t('dashboard.site.title') }}</h2>
    <dl class="card grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x md:rtl:divide-x-reverse divide-border">
      <div v-for="item in items" :key="item.key" class="p-4 flex flex-col-reverse">
        <dt class="text-xs text-text-muted mt-1">{{ item.label }}</dt>
        <dd class="num text-2xl font-medium">{{ item.value }}</dd>
      </div>
    </dl>
  </section>
</template>

<script setup lang="ts">
import type { PublicStats } from '~~/server/utils/publicStats';

defineProps<{ compact?: boolean }>();
const { t, locale } = useI18n();
const expanded = ref(false);
const route = useRoute();
watch(() => route.fullPath, () => { expanded.value = false; });
const { data: site } = useSharedFetch<PublicStats>('/api/stats/public', { lazy: true });
const items = computed(() => {
  const count = (n: number | null | undefined) => n == null ? '—' : n.toLocaleString(locale.value);
  return [
    { key: 'members', icon: 'ph:users-three', value: count(site.value?.members) },
    { key: 'activePeers', icon: 'ph:pulse', value: count(site.value?.activePeers) },
    { key: 'seededTorrents', icon: 'ph:broadcast', value: count(site.value?.seededTorrents) },
    { key: 'shared', icon: 'ph:hard-drives', value: site.value ? formatSize(site.value.shared) : '—' },
  ].map(item => ({ ...item, label: t('dashboard.site.' + item.key) }));
});
</script>

<style scoped>
.site-stats { container-type:inline-size; flex:1; min-width:36px }
.summary { display:flex; align-items:center; justify-content:space-evenly; gap:8px; width:100%; max-width:660px; margin:auto; min-height:42px; border-radius:14px; transition:background .2s }

.toggle { display:none }
.metric { display:grid; grid-template-columns:auto minmax(0,1fr); align-items:center; text-align:start; column-gap:8px; min-width:0 }
.metric .iconify { grid-row:1/3; font-size:18px; color:rgb(var(--free)) }
.caption { color:rgb(var(--ink-2)); font-size:11px; line-height:15px }
.metric .num { font-size:13px; font-weight:600; line-height:16px }
@container (max-width:455px) {
  .metric { column-gap:4px }
  .metric .num { font-size:12px }
  .caption { font-size:10px }
  .metric .iconify { display:none }
  .metric { grid-template-columns:minmax(0,1fr) }
}
@container (max-width:335px) {
  .summary { display:none }
  .toggle { display:grid; place-items:center; width:36px; height:40px; margin-inline-start:auto; font-size:20px; color:rgb(var(--free)) }
  .summary.expanded {
    display:grid; position:absolute; inset-inline:0; top:calc(100% + 6px); padding:14px;
    grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; border:1px solid rgb(var(--line));
    background:rgb(var(--surface)/.98); border-radius:14px;
  }
  .summary .metric { grid-template-columns:auto minmax(0,1fr); column-gap:9px }
  .summary .metric .iconify { display:block }
  .summary .caption { font-size:12px }
}
</style>
