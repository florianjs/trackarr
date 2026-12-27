<template>
  <section class="card">
    <div class="card-header">
      <div class="flex items-center gap-2">
        <Icon name="ph:robot" class="text-text-muted" />
        <h3 class="text-sm font-medium text-text-primary">{{ t('mcp.mcp.title') }}</h3>
      </div>
      <span v-if="settings" class="text-xs text-text-muted" role="status">
        {{ t(settings.settings.mcpEnabled ? 'common.enabled' : 'common.disabled') }}
      </span>
    </div>
    <div class="card-body space-y-6">
      <p class="text-sm text-text-secondary">{{ t('mcp.mcp.description') }}</p>
      <template v-if="settings">
        <div v-if="!settings.settings.apiEnabled" class="flex flex-wrap items-center gap-3">
          <p role="status" class="text-sm text-warning">{{ t('mcp.mcp.requiresApi') }}</p>
          <NuxtLink :to="{ path: '/admin/integrations', query: { section: 'api' } }" class="btn btn-secondary">
            {{ t('mcp.api.title') }}
          </NuxtLink>
        </div>
        <p v-else-if="!settings.configured" role="status" class="text-sm text-warning">{{ t('mcp.mcp.needsConfiguration') }}</p>
        <SettingsGroup :label="t('mcp.mcp.status.label')" :description="t('mcp.mcp.status.description')">
          <div class="flex items-center gap-3">
            <ToggleSwitch v-model="enabled" :aria-label="t('mcp.mcp.status.label')" :disabled="saving || !settings.settings.apiEnabled || !settings.configured" />
            <span class="text-xs text-text-muted">{{ t(enabled ? 'common.enabled' : 'common.disabled') }}</span>
          </div>
        </SettingsGroup>
        <SettingsGroup v-if="settings.endpoint" :label="t('mcp.member.url')">
          <input :value="settings.endpoint" readonly class="input w-full font-mono text-sm" :aria-label="t('mcp.member.url')" />
        </SettingsGroup>
        <p class="text-xs text-text-muted">{{ t('mcp.mcp.usesApi') }}</p>
        <a :href="REST_API_DOCS" class="inline-block text-sm text-text-secondary underline">{{ t('mcp.docs.api') }}</a>
        <button type="button" class="btn btn-primary w-full" :disabled="saving || !changed" @click="save">
          {{ saving ? t('common.saving') : t('common.saveChanges') }}
        </button>
      </template>
      <p v-if="message" role="status" class="text-sm" :class="message.ok ? 'text-success' : 'text-error'">{{ message.text }}</p>
      <p v-if="error" role="alert" class="text-sm text-error">{{ t('mcp.mcp.unavailable') }}</p>
      <button v-if="stale || error" type="button" class="btn btn-secondary" @click="reload">{{ t('common.refresh') }}</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { REST_API_DOCS } from '~~/shared/utils/integrationDocs';
type Settings = { apiEnabled: boolean; mcpEnabled: boolean; legacyImportEnabled: boolean; audience: string; scopes: string[]; requestLimit: number; writeLimit: number; windowSeconds: number; enableLogging: boolean };
type SettingsView = { settings: Settings; revision: string; configured: boolean; endpoint: string | null; restEndpoint: string | null };

const { t } = useI18n();
const { data: settings, error, refresh } = await useFetch<SettingsView>('/api/admin/mcp');
const enabled = ref(false);
const saving = ref(false);
const stale = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);

watch(settings, current => {
  if (current && !saving.value) enabled.value = current.settings.mcpEnabled;
}, { immediate: true, flush: 'sync' });
const changed = computed(() => !!settings.value && enabled.value !== settings.value.settings.mcpEnabled && !stale.value);

async function save() {
  if (!settings.value || !changed.value) return;
  saving.value = true;
  message.value = null;
  try {
    const next = { ...settings.value.settings, mcpEnabled: enabled.value };
    const updated = await $fetch<SettingsView>('/api/admin/mcp', {
      method: 'PUT', body: { settings: next, revision: settings.value.revision },
    });
    settings.value = updated;
    enabled.value = updated.settings.mcpEnabled;
    message.value = { ok: true, text: t('mcp.mcp.saved') };
  } catch (failure) {
    stale.value = (failure as { statusCode?: number }).statusCode === 409;
    message.value = { ok: false, text: t(stale.value ? 'mcp.mcp.conflict' : 'mcp.mcp.saveFailed') };
  } finally {
    saving.value = false;
  }
}

async function reload() {
  await refresh();
  if (settings.value && !error.value) {
    enabled.value = settings.value.settings.mcpEnabled;
    stale.value = false;
    message.value = null;
  }
}
</script>
