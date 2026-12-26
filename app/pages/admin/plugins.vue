<template>
  <div class="space-y-4">
    <div class="filters">
      <input v-model="query" type="search" class="input flex-1 min-w-0" :placeholder="t('common.search')" :aria-label="t('common.search')">
      <select v-model="filter" class="input !w-auto" :aria-label="t('plugins.nav.label')">
        <option v-for="value in ['all','enabled','disabled']" :key="value" :value="value">{{ t('common.'+value) }}</option>
      </select>
      <NuxtLink to="/admin/editor" class="btn btn-secondary"><Icon name="ph:cursor-click" />{{ t('appearance.editor.open') }}</NuxtLink>
    </div>
    <p v-if="error" role="alert">{{ t('plugins.failed') }} <button class="underline" @click="refresh()">{{ t('common.refresh') }}</button></p>
    <p v-else-if="!rows">{{ t('common.loading') }}</p>
    <p v-else-if="!matches.length" class="text-text-secondary">{{ t('plugins.empty') }}</p>
    <template v-if="rows">
      <AdminIntegratedPlugin v-for="row in integrated" v-show="matches.includes(row.config.id)" :key="row.config.id"
        :state="row" :pending="status === 'pending'" @reload="refresh()" />
      <AdminPluginPanel v-for="id in STORED_PLUGIN_IDS" v-show="matches.includes(id)" :id="id" :key="id"
        :state="stored.get(id)" @changed="update" @reload="refresh()" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { PLUGIN_IDS, STORED_PLUGIN_IDS, SITE_PLUGINS, type IntegratedPluginState, type PluginState } from '~~/shared/utils/sitePlugins';
const { t } = useI18n();
const filter = ref('all');
const query = ref('');
const { data: fetched, error, refresh, status } = await useFetch<(PluginState | IntegratedPluginState)[]>('/api/admin/plugins');
// A failed refresh clears useFetch data. Keep open forms and their revisions.
const rows = shallowRef(fetched.value);
watch(fetched, value => {
  if (value) rows.value = value;
});
const integrated = computed(() => rows.value?.filter((row): row is IntegratedPluginState => 'available' in row) ?? []);
const stored = computed(() => new Map(rows.value?.filter(row => 'revision' in row).map(row => [row.config.id, row])));
const matches = computed(() => PLUGIN_IDS.filter(id => {
  const row = rows.value?.find(row => row.config.id === id);
  const active = row?.enabled && (!('available' in row) || row.available || id === 'telegram' || id === 'artwork');
  const { title, hint } = SITE_PLUGINS[id];
  return (filter.value === 'all' || filter.value === (active ? 'enabled' : 'disabled'))
    && [t(title), t(hint)].join(' ').toLowerCase().includes(query.value.trim().toLowerCase());
}));
function update(next: PluginState) {
  rows.value = [...(rows.value ?? []).filter(row => row.config.id !== next.config.id), next];
}
</script>

<style scoped>
.filters { display:grid; grid-template-columns:minmax(0,1fr) auto auto; align-items:center; gap:12px }
@media (max-width:760px) {
  .filters { grid-template-columns:minmax(0,1fr) auto }
  .filters a { grid-column:1 / -1; white-space:normal; text-align:center }
  .filters select { max-width:9rem }
}
</style>
