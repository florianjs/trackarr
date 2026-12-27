<template>
  <div class="space-y-6">
    <nav class="section-nav" :aria-label="t('mcp.nav')">
      <NuxtLink
        v-for="tab in mcpAdminTabs"
        :key="tab.id"
        :to="{ path: '/admin/integrations', query: { section: 'mcp', tab: tab.id } }"
        :aria-current="selected === tab.id ? 'page' : undefined"
        :class="{ selected: selected === tab.id }"
      >
        <Icon :name="tab.icon" />{{ t(tab.label) }}
      </NuxtLink>
    </nav>

    <AdminMcpActivity v-if="selected === 'config' || selected === 'accounts' || selected === 'logs'" :panel="selected" />

    <div v-if="selected === 'config'" class="card">
      <div class="card-header">
        <div class="flex items-center gap-2">
          <Icon name="ph:robot" class="text-text-muted" />
          <h3 class="text-sm font-medium text-text-primary">{{ t('mcp.admin.title') }}</h3>
        </div>
      </div>
      <div class="card-body space-y-6">
        <p class="text-xs text-text-muted">{{ t('mcp.admin.description') }}</p>
        <template v-if="settings">
          <p v-if="!settings.configured" role="status" class="text-sm text-warning">{{ t('mcp.admin.needsConfiguration') }}</p>
          <SettingsGroup :label="t('mcp.member.url')" v-if="settings.endpoint">
            <input :value="settings.endpoint" readonly class="input w-full font-mono text-sm" :aria-label="t('mcp.member.url')" />
          </SettingsGroup>
          <SettingsGroup :label="t('mcp.admin.audience.label')" :description="t('mcp.admin.audience.description')">
            <div class="flex flex-wrap gap-2">
              <button
                v-for="option in MCP_AUDIENCES"
                :key="option"
                type="button"
                class="btn !py-2 text-sm"
                :class="configuration.audience === option ? 'btn-primary' : 'btn-secondary'"
                :aria-pressed="configuration.audience === option"
                :disabled="saving"
                @click="configuration.audience = option"
              >
                {{ t(`mcp.admin.audience.${option}`) }}
              </button>
            </div>
          </SettingsGroup>
          <SettingsGroup :label="t('mcp.admin.capabilities.label')" :description="t('mcp.admin.capabilities.description')">
            <McpScopePicker v-model="configuration.scopes" :available="MCP_SCOPES" :disabled="saving" />
          </SettingsGroup>
          <SettingsGroup :label="t('mcp.admin.logging')" :description="t('mcp.admin.loggingDescription')">
            <div class="flex items-center gap-3">
              <ToggleSwitch v-model="configuration.enableLogging" :aria-label="t('mcp.admin.logging')" :disabled="saving" />
              <span class="text-xs text-text-muted">{{ t(configuration.enableLogging ? 'common.enabled' : 'common.disabled') }}</span>
            </div>
          </SettingsGroup>
          <button type="button" class="btn btn-primary w-full" :disabled="saving || !configurationChanged || stale" @click="save('config')">
            {{ saving ? t('common.saving') : t('common.saveChanges') }}
          </button>
        </template>
        <span v-else-if="!error" class="text-xs text-text-muted">{{ t('common.loading') }}</span>
      </div>
    </div>

    <AdminApiRateLimits
      v-if="selected === 'limits'"
      v-model:draft="quota"
      :fields="fields"
      :presets="presets"
      :disabled="!settings || stale"
      :saving="saving"
      :can-save="quotaChanged && !stale"
      @save="save('limits')"
    >
      <template #title>{{ t('mcp.admin.rateLimit.label') }}</template>
      <template #intro>{{ t('mcp.admin.rateLimit.description') }}</template>
    </AdminApiRateLimits>

    <div v-if="selected === 'config' || selected === 'limits'" class="space-y-2" aria-live="polite">
      <p v-if="message" role="status" class="text-sm" :class="message.ok ? 'text-success' : 'text-error'">{{ message.text }}</p>
      <p v-if="error" role="alert" class="text-sm text-error">{{ t('mcp.admin.unavailable') }}</p>
      <button v-if="stale || error" type="button" class="btn btn-secondary" @click="reload">{{ t('common.refresh') }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { DEFAULT_MCP_SETTINGS, MCP_AUDIENCES, MCP_SCOPES, type McpSettings, type McpSettingsView } from '~~/shared/utils/mcp';
import { mcpAdminTabs } from '~/composables/useAdminNavigation';
import type { ApiRateLimitDraft } from './ApiRateLimits.vue';

const { t } = useI18n();
const route = useRoute();
const selected = computed(() => mcpAdminTabs.find(tab => tab.id === route.query.tab)?.id ?? 'config');
const { data: settings, error, refresh } = await useFetch<McpSettingsView>('/api/admin/mcp');
const asConfiguration = (value: McpSettings) => ({
  audience: value.audience, scopes: [...value.scopes], enableLogging: value.enableLogging,
});
const asQuota = (value: McpSettings): ApiRateLimitDraft => ({
  windowSeconds: value.windowSeconds, limits: { requests: value.requestLimit, writes: value.writeLimit },
});
const configuration = ref(asConfiguration(DEFAULT_MCP_SETTINGS));
const quota = ref(asQuota(DEFAULT_MCP_SETTINGS));
const saving = ref(false);
const stale = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);
let savedPanel: 'config' | 'limits' | null = null;

watch(settings, (current) => {
  if (!current || saving.value) return;
  if (savedPanel) {
    savedPanel = null;
    return;
  }
  configuration.value = asConfiguration(current.settings);
  quota.value = asQuota(current.settings);
}, { immediate: true, flush: 'sync' });

watch(selected, () => { if (!stale.value) message.value = null; });
const fields = computed(() => [
  { id: 'requests', label: t('mcp.admin.rateLimit.requests'), description: t('mcp.admin.rateLimit.requestsDescription'), max: 1000, reference: 100 },
  { id: 'writes', label: t('mcp.admin.rateLimit.writes'), description: t('mcp.admin.rateLimit.writesDescription'), max: 500, reference: 50 },
]);
const presets = computed(() => [
  { label: t('admin.torznabRateLimit.strict'), windowSeconds: 60, limits: { requests: 20, writes: 5 } },
  { label: t('admin.torznabRateLimit.default'), windowSeconds: DEFAULT_MCP_SETTINGS.windowSeconds, limits: { requests: DEFAULT_MCP_SETTINGS.requestLimit, writes: DEFAULT_MCP_SETTINGS.writeLimit } },
  { label: t('admin.torznabRateLimit.relaxed'), windowSeconds: 60, limits: { requests: 90, writes: 30 } },
  { label: t('admin.torznabRateLimit.generous'), windowSeconds: 60, limits: { requests: 150, writes: 50 } },
]);
const quotaChanged = computed(() => !!settings.value && JSON.stringify(quota.value) !== JSON.stringify(asQuota(settings.value.settings)));
const configurationChanged = computed(() => !!settings.value &&
  JSON.stringify(configuration.value) !== JSON.stringify(asConfiguration(settings.value.settings)));

async function save(panel: 'config' | 'limits') {
  if (!settings.value || stale.value || saving.value) return;
  const { settings: saved, revision } = settings.value;
  const next = panel === 'config'
    ? { ...saved, ...configuration.value }
    : { ...saved, requestLimit: quota.value.limits.requests!, writeLimit: quota.value.limits.writes!, windowSeconds: quota.value.windowSeconds };
  saving.value = true;
  message.value = null;
  try {
    const updated = await $fetch<McpSettingsView>('/api/admin/mcp', { method: 'PUT', body: { settings: next, revision } });
    savedPanel = panel;
    settings.value = updated;
    if (panel === 'config') configuration.value = asConfiguration(updated.settings);
    else quota.value = asQuota(updated.settings);
    message.value = { ok: true, text: t('mcp.admin.saved') };
  } catch (error) {
    stale.value = (error as { statusCode?: number }).statusCode === 409;
    message.value = { ok: false, text: t(stale.value ? 'mcp.admin.conflict' : 'mcp.admin.saveFailed') };
  } finally {
    saving.value = false;
  }
}

async function reload() {
  await refresh();
  if (!error.value && settings.value) {
    configuration.value = asConfiguration(settings.value.settings);
    quota.value = asQuota(settings.value.settings);
    stale.value = false;
    message.value = null;
  }
}
</script>
