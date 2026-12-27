<template>
  <AdminApiRateLimits
    v-model:draft="draft"
    :fields="fields"
    :presets="presets"
    :saving="saving"
    :disabled="loading || !config"
    :can-save="hasChanges"
    @save="saveChanges"
  >
    <template #title>{{ t('admin.torznabRateLimit.title') }}</template>
    <template #intro>{{ t('admin.torznabRateLimit.intro') }}</template>
    <template #note>{{ t('admin.torznabRateLimit.immediateNote') }}</template>
  </AdminApiRateLimits>
</template>

<script setup lang="ts">
import type { ApiRateLimitDraft, ApiRateLimitField, ApiRateLimitPreset } from './ApiRateLimits.vue';

const { t } = useI18n();
interface TorznabConfig {
  enabled: boolean;
  rateLimitSearch: number;
  rateLimitDownload: number;
  rateLimitWindow: number;
  enableLogging: boolean;
  allowedCategories: string[];
}
const props = defineProps<{ config?: TorznabConfig; loading?: boolean; saveUpdates: (updates: Partial<TorznabConfig>) => Promise<void> }>();
const saving = ref(false);
const draft = ref<ApiRateLimitDraft>({ windowSeconds: 60, limits: { search: 30, download: 20 } });
const fields = computed<ApiRateLimitField[]>(() => [
  { id: 'search', label: t('admin.torznabRateLimit.searchLabel'), description: t('admin.torznabRateLimit.searchDescription'), max: 1000, reference: 100 },
  { id: 'download', label: t('admin.torznabRateLimit.downloadLabel'), description: t('admin.torznabRateLimit.downloadDescription'), max: 500, reference: 50 },
]);
const presets = computed<ApiRateLimitPreset[]>(() => [
  { label: t('admin.torznabRateLimit.strict'), windowSeconds: 60, limits: { search: 10, download: 5 } },
  { label: t('admin.torznabRateLimit.default'), windowSeconds: 60, limits: { search: 30, download: 20 } },
  { label: t('admin.torznabRateLimit.relaxed'), windowSeconds: 60, limits: { search: 60, download: 40 } },
  { label: t('admin.torznabRateLimit.generous'), windowSeconds: 60, limits: { search: 100, download: 50 } },
]);
watch(() => props.config, config => {
  if (config) draft.value = { windowSeconds: config.rateLimitWindow, limits: { search: config.rateLimitSearch, download: config.rateLimitDownload } };
}, { immediate: true });
const hasChanges = computed(() => {
  const config = props.config;
  return !!config && (draft.value.windowSeconds !== config.rateLimitWindow || draft.value.limits.search !== config.rateLimitSearch || draft.value.limits.download !== config.rateLimitDownload);
});
async function saveChanges() {
  saving.value = true;
  try {
    await props.saveUpdates({ rateLimitWindow: draft.value.windowSeconds, rateLimitSearch: draft.value.limits.search, rateLimitDownload: draft.value.limits.download });
  } finally {
    saving.value = false;
  }
}
</script>
