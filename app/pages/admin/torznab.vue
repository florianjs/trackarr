<template>
  <div class="space-y-6">
    <div v-show="selected === 'config'" class="space-y-5">
    <AdminTorznabStats :stats="data?.stats" :loading="pending" />

    <!-- Configuration -->
    <AdminTorznabConfig
      :config="data?.config"
      :loading="pending"
      @update="handleConfigUpdate"
    />

    </div>

    <!-- Rate Limiting -->
    <AdminTorznabRateLimiting v-show="selected === 'limits'"
      :config="data?.config"
      :loading="pending"
      @update="handleConfigUpdate"
    />

    <!-- API Users -->
    <AdminTorznabUsers v-if="selected === 'users'" />

    <!-- Request Logs -->
    <AdminTorznabLogs v-if="selected === 'logs'" />

    <!-- Blacklist -->
    <AdminTorznabBlacklist v-if="selected === 'blacklist'" />
  </div>
</template>

<script setup lang="ts">
const { selected } = useAdminNavigation();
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

interface TorznabData {
  config: TorznabConfig;
  stats: TorznabStats;
}

const { data, pending, refresh } =
  await useFetch<TorznabData>('/api/admin/torznab');

async function handleConfigUpdate(updates: Partial<TorznabConfig>) {
  try {
    await $fetch('/api/admin/torznab', {
      method: 'PUT',
      body: updates,
    });
    await refresh();
  } catch (error) {
    console.error('Failed to update Torznab config:', error);
  }
}
</script>
