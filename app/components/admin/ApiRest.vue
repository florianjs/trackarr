<template>
  <div class="space-y-6">
    <nav class="section-nav" :aria-label="t('mcp.api.title')">
      <NuxtLink
        v-for="tab in apiRestAdminTabs"
        :key="tab.id"
        :to="{ path: '/admin/integrations', query: { section: 'api', tab: tab.id } }"
        :aria-current="selected === tab.id ? 'page' : undefined"
        :class="{ selected: selected === tab.id }"
      >
        <Icon :name="tab.icon" />{{ t(tab.label) }}
      </NuxtLink>
    </nav>
    <a :href="REST_API_DOCS" class="inline-flex items-center gap-2 text-sm text-text-secondary hover:underline">
      <Icon name="ph:book-open" aria-hidden="true" />{{ t('mcp.docs.api') }}
    </a>

    <AdminMcpActivity v-if="selected === 'config' || selected === 'accounts' || selected === 'logs'" :panel="selected" />

    <section v-if="selected === 'config'" class="card">
      <div class="card-header">
        <div class="flex items-center gap-2">
          <Icon name="ph:brackets-curly" class="text-text-muted" />
          <h3 class="text-sm font-medium text-text-primary">{{ t('mcp.api.title') }}</h3>
        </div>
        <span v-if="settings" class="text-xs text-text-muted" role="status">
          {{ t(configuration.apiEnabled ? 'common.enabled' : 'common.disabled') }}
        </span>
      </div>
      <div class="card-body space-y-6">
        <p class="text-xs text-text-muted">{{ t('mcp.api.description') }}</p>
        <template v-if="settings">
          <p v-if="!settings.configured" role="status" class="text-sm text-warning">{{ t('mcp.api.needsConfiguration') }}</p>
          <SettingsGroup :label="t('mcp.api.status.label')" :description="t('mcp.api.status.description')">
            <div class="flex items-center gap-3">
              <ToggleSwitch v-model="configuration.apiEnabled" :aria-label="t('mcp.api.status.label')" :disabled="saving || !settings.configured && !configuration.apiEnabled" />
              <span class="text-xs text-text-muted">{{ t(configuration.apiEnabled ? 'common.enabled' : 'common.disabled') }}</span>
            </div>
          </SettingsGroup>
          <SettingsGroup v-if="settings.restEndpoint" :label="t('mcp.api.endpoint')">
            <input :value="settings.restEndpoint" readonly class="input w-full font-mono text-sm" :aria-label="t('mcp.api.endpoint')" />
          </SettingsGroup>
          <SettingsGroup :label="t('mcp.api.audience.label')" :description="t('mcp.api.audience.description')">
            <div class="flex flex-wrap gap-2">
              <button
                v-for="option in MCP_AUDIENCES.filter(audience => audience !== 'off')"
                :key="option"
                type="button"
                class="btn !py-2 text-sm"
                :class="configuration.audience === option ? 'btn-primary' : 'btn-secondary'"
                :aria-pressed="configuration.audience === option"
                :disabled="saving || !configuration.apiEnabled"
                @click="configuration.audience = option"
              >
                {{ t(`mcp.api.audience.${option}`) }}
              </button>
            </div>
          </SettingsGroup>
          <SettingsGroup :label="t('mcp.api.capabilities.label')" :description="t('mcp.api.capabilities.description')">
            <McpScopePicker v-model="configuration.scopes" :available="MCP_SCOPES" :disabled="saving || !configuration.apiEnabled" />
          </SettingsGroup>
          <SettingsGroup :label="t('mcp.api.legacyImport.label')" :description="t('mcp.api.legacyImport.description')">
            <div class="flex items-center gap-3">
              <ToggleSwitch v-model="configuration.legacyImportEnabled" :aria-label="t('mcp.api.legacyImport.label')" :disabled="saving" />
              <span class="text-xs text-text-muted">{{ t(configuration.legacyImportEnabled ? 'common.enabled' : 'common.disabled') }}</span>
            </div>
          </SettingsGroup>
          <SettingsGroup :label="t('mcp.api.logging')" :description="t('mcp.api.loggingDescription')">
            <div class="flex items-center gap-3">
              <ToggleSwitch v-model="configuration.enableLogging" :aria-label="t('mcp.api.logging')" :disabled="saving" />
              <span class="text-xs text-text-muted">{{ t(configuration.enableLogging ? 'common.enabled' : 'common.disabled') }}</span>
            </div>
          </SettingsGroup>
          <button type="button" class="btn btn-primary w-full" :disabled="saving || !configurationChanged || stale || !configurationValid" @click="save('config')">
            {{ saving ? t('common.saving') : t('common.saveChanges') }}
          </button>
        </template>
        <span v-else-if="!error" class="text-xs text-text-muted">{{ t('common.loading') }}</span>
      </div>
    </section>

    <AdminApiRateLimits
      v-if="selected === 'limits'"
      v-model:draft="quota"
      :fields="fields"
      :presets="presets"
      :disabled="!settings || stale || !configuration.apiEnabled"
      :saving="saving"
      :can-save="quotaChanged && !stale"
      @save="save('limits')"
    >
      <template #title>{{ t('mcp.api.rateLimit.label') }}</template>
      <template #intro>{{ t('mcp.api.rateLimit.description') }}</template>
    </AdminApiRateLimits>

    <div v-if="selected === 'config' || selected === 'limits'" class="space-y-2" aria-live="polite">
      <p v-if="message" role="status" class="text-sm" :class="message.ok ? 'text-success' : 'text-error'">{{ message.text }}</p>
      <p v-if="error" role="alert" class="text-sm text-error">{{ t('mcp.api.unavailable') }}</p>
      <button v-if="stale || error" type="button" class="btn btn-secondary" @click="reload">{{ t('common.refresh') }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { REST_API_DOCS } from '~~/shared/utils/integrationDocs';
import { MCP_AUDIENCES, MCP_SCOPES } from '~~/shared/utils/mcp';
import { apiRestAdminTabs } from '~/composables/useAdminNavigation';
import type { ApiRateLimitDraft } from './ApiRateLimits.vue';

type Scope = typeof MCP_SCOPES[number];
type Settings = {
  apiEnabled: boolean;
  mcpEnabled: boolean;
  legacyImportEnabled: boolean;
  audience: typeof MCP_AUDIENCES[number];
  scopes: Scope[];
  requestLimit: number;
  writeLimit: number;
  windowSeconds: number;
  enableLogging: boolean;
};
type SettingsView = { settings: Settings; revision: string; configured: boolean; endpoint: string | null; restEndpoint: string | null };

const { t } = useI18n();
const route = useRoute();
const selected = computed(() => apiRestAdminTabs.find(tab => tab.id === route.query.tab)?.id ?? 'config');
const { data: settings, error, refresh } = await useFetch<SettingsView>('/api/admin/mcp');
const copyConfiguration = (value: Settings) => ({
  apiEnabled: value.apiEnabled,
  legacyImportEnabled: value.legacyImportEnabled,
  audience: value.audience,
  scopes: [...value.scopes],
  enableLogging: value.enableLogging,
});
const copyQuota = (value: Settings): ApiRateLimitDraft => ({
  windowSeconds: value.windowSeconds,
  limits: { requests: value.requestLimit, writes: value.writeLimit },
});
const configuration = ref(copyConfiguration({
  apiEnabled: false, mcpEnabled: false, legacyImportEnabled: true, audience: 'off', scopes: [], requestLimit: 60, writeLimit: 20, windowSeconds: 60, enableLogging: false,
}));
const quota = ref<ApiRateLimitDraft>({ windowSeconds: 60, limits: { requests: 60, writes: 20 } });
const saving = ref(false);
const stale = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);
let savedPanel: 'config' | 'limits' | null = null;

watch(settings, current => {
  if (savedPanel) {
    savedPanel = null;
    return;
  }
  if (!current || saving.value) return;
  configuration.value = copyConfiguration(current.settings);
  quota.value = copyQuota(current.settings);
}, { immediate: true, flush: 'sync' });
watch(selected, () => { if (!stale.value) message.value = null; });

const fields = computed(() => [
  { id: 'requests', label: t('mcp.api.rateLimit.requests'), description: t('mcp.api.rateLimit.requestsDescription'), max: 1000, reference: 100 },
  { id: 'writes', label: t('mcp.api.rateLimit.writes'), description: t('mcp.api.rateLimit.writesDescription'), max: 500, reference: 50 },
]);
const presets = computed(() => [
  { label: t('admin.torznabRateLimit.strict'), windowSeconds: 60, limits: { requests: 20, writes: 5 } },
  { label: t('admin.torznabRateLimit.default'), windowSeconds: 60, limits: { requests: 60, writes: 20 } },
  { label: t('admin.torznabRateLimit.relaxed'), windowSeconds: 60, limits: { requests: 90, writes: 30 } },
  { label: t('admin.torznabRateLimit.generous'), windowSeconds: 60, limits: { requests: 150, writes: 50 } },
]);
const configurationValid = computed(() => !configuration.value.apiEnabled ||
  (configuration.value.audience !== 'off' && configuration.value.scopes.length > 0));
const configurationChanged = computed(() => !!settings.value && JSON.stringify(configuration.value) !== JSON.stringify(copyConfiguration(settings.value.settings)));
const quotaChanged = computed(() => !!settings.value && JSON.stringify(quota.value) !== JSON.stringify(copyQuota(settings.value.settings)));

async function save(panel: 'config' | 'limits') {
  if (!settings.value || saving.value || stale.value) return;
  const { settings: saved, revision } = settings.value;
  const next: Settings = panel === 'config'
    ? { ...saved, ...configuration.value, mcpEnabled: saved.mcpEnabled }
    : { ...saved, requestLimit: quota.value.limits.requests!, writeLimit: quota.value.limits.writes!, windowSeconds: quota.value.windowSeconds };
  saving.value = true;
  message.value = null;
  try {
    const updated = await $fetch<SettingsView>('/api/admin/mcp', { method: 'PUT', body: { settings: next, revision } });
    savedPanel = panel;
    settings.value = updated;
    if (panel === 'config') configuration.value = copyConfiguration(updated.settings);
    else quota.value = copyQuota(updated.settings);
    message.value = { ok: true, text: t('mcp.api.saved') };
  } catch (failure) {
    stale.value = (failure as { statusCode?: number }).statusCode === 409;
    message.value = { ok: false, text: t(stale.value ? 'mcp.api.conflict' : 'mcp.api.saveFailed') };
  } finally {
    saving.value = false;
  }
}

async function reload() {
  await refresh();
  if (settings.value && !error.value) {
    configuration.value = copyConfiguration(settings.value.settings);
    quota.value = copyQuota(settings.value.settings);
    stale.value = false;
    message.value = null;
  }
}
</script>
