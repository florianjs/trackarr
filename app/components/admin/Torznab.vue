<template>
  <div class="space-y-6">
    <nav class="section-nav" :aria-label="t('admin.nav.torznab.label')">
      <NuxtLink
        v-for="tab in tabs"
        :key="tab.id"
        :to="{ path: '/admin/integrations', query: { section: 'torznab', tab: tab.id } }"
        :aria-current="selected === tab.id ? 'page' : undefined"
        :class="{ selected: selected === tab.id }"
      >
        <Icon :name="tab.icon" />{{ t(tab.label) }}
      </NuxtLink>
    </nav>

    <div v-show="selected === 'config'" class="space-y-5">
      <AdminTorznabStats :stats="data?.stats" :loading="pending" />
      <AdminTorznabConfig :config="data?.config" :loading="pending" @update="handleConfigUpdate" />
    </div>
    <AdminTorznabRateLimiting v-show="selected === 'limits'" :config="data?.config" :loading="pending" :save-updates="handleConfigUpdate" />
    <AdminTorznabUsers v-if="selected === 'users'" />
    <AdminTorznabLogs v-if="selected === 'logs'" />
    <AdminTorznabBlacklist v-if="selected === 'blacklist'" />
  </div>
</template>

<script setup lang="ts">
import { torznabAdminTabs } from '~/composables/useAdminNavigation';

const { t } = useI18n();
const route = useRoute();

interface TorznabConfig {
  enabled: boolean;
  rateLimitSearch: number;
  rateLimitDownload: number;
  rateLimitWindow: number;
  enableLogging: boolean;
  allowedCategories: string[];
}
interface TorznabStats {
  totalRequests: number;
  searchRequests: number;
  downloadRequests: number;
  capsRequests: number;
  tvSearchRequests: number;
  movieSearchRequests: number;
  errorsCount: number;
  uniqueUsers: number;
  avgResponseTime: number;
  last24hRequests: number;
}
interface TorznabData { config: TorznabConfig; stats: TorznabStats }

const tabs = torznabAdminTabs;
const selected = computed(() => tabs.find(tab => tab.id === route.query.tab)?.id ?? 'config');
const { data, pending, refresh } = await useFetch<TorznabData>('/api/admin/torznab');

async function handleConfigUpdate(updates: Partial<TorznabConfig>) {
  try {
    await $fetch('/api/admin/torznab', { method: 'PUT', body: updates });
    await refresh();
  } catch (error) {
    console.error('Failed to update Torznab config:', error);
  }
}
</script>
