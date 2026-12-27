<template>
  <div class="card">
    <div class="card-header">
      <div class="flex items-center gap-2">
        <Icon name="ph:robot" />
        <h3>{{ t('mcp.admin.title') }}</h3>
      </div>
    </div>
    <div class="card-body space-y-6">
      <p class="text-sm text-text-secondary">{{ t('mcp.admin.description') }}</p>

      <template v-if="settings">
        <p v-if="!settings.configured" role="status" class="text-sm text-warning">{{ t('mcp.admin.needsConfiguration') }}</p>
        <SettingsGroup :label="t('mcp.admin.audience.label')" :description="t('mcp.admin.audience.description')">
          <div class="flex flex-wrap gap-2">
            <button
              v-for="option in audiences"
              :key="option"
              type="button"
              class="btn !py-2 text-sm"
              :class="draft.audience === option ? 'btn-primary' : 'btn-secondary'"
              :aria-pressed="draft.audience === option"
              :disabled="saving"
              @click="draft.audience = option"
            >
              {{ t(`mcp.admin.audience.${option}`) }}
            </button>
          </div>
        </SettingsGroup>

        <SettingsGroup :label="t('mcp.admin.capabilities.label')" :description="t('mcp.admin.capabilities.description')">
          <div class="space-y-3">
            <label v-for="scope in scopes" :key="scope" class="flex items-start gap-3 text-sm text-text-primary">
              <input
                v-model="draft.scopes"
                type="checkbox"
                :value="scope"
                :disabled="saving"
                class="mt-0.5 size-4 rounded border-border bg-bg-tertiary text-site-tone focus:ring-site-tone"
              />
              <span>
                <span class="font-medium">{{ t(`mcp.scopes.${scope}.label`) }}</span>
                <span class="block mt-0.5 text-xs text-text-muted">{{ t(`mcp.scopes.${scope}.description`) }}</span>
              </span>
            </label>
          </div>
        </SettingsGroup>

        <SettingsGroup :label="t('mcp.admin.rateLimit.label')" :description="t('mcp.admin.rateLimit.description')">
          <div class="flex flex-wrap items-center gap-3">
            <input
              v-model.number="draft.requestLimit"
              type="number"
              min="1"
              max="1000"
              class="input w-28"
              :disabled="saving"
              :aria-label="t('mcp.admin.rateLimit.requests')"
            />
            <span class="text-sm text-text-muted">{{ t('mcp.admin.rateLimit.requests') }}</span>
            <span class="text-sm text-text-muted">{{ t('mcp.admin.rateLimit.per') }}</span>
            <input
              v-model.number="draft.windowSeconds"
              type="number"
              min="10"
              max="3600"
              class="input w-28"
              :disabled="saving"
              :aria-label="t('mcp.admin.rateLimit.seconds')"
            />
            <span class="text-sm text-text-muted">{{ t('mcp.admin.rateLimit.seconds') }}</span>
          </div>
        </SettingsGroup>

        <p v-if="message" role="status" class="text-sm" :class="message.ok ? 'text-success' : 'text-error'">
          {{ message.text }}
        </p>
        <button v-if="stale" type="button" class="btn btn-secondary" @click="reload">{{ t('torrents.list.retry') }}</button>
        <button type="button" class="btn btn-primary w-full" :disabled="saving || unchanged || !validRate" @click="save">
          <Icon v-if="saving" name="ph:circle-notch" class="animate-spin" />
          {{ saving ? t('common.loading') : t('common.save') }}
        </button>
      </template>

      <div v-else-if="error" role="alert" class="space-y-3 text-sm text-error">
        <p>{{ t('mcp.admin.unavailable') }}</p>
        <button type="button" class="btn btn-secondary !py-2 text-xs" @click="refresh()">{{ t('torrents.list.retry') }}</button>
      </div>
      <span v-else class="text-xs text-text-muted">{{ t('common.loading') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { DEFAULT_MCP_SETTINGS, MCP_AUDIENCES, MCP_SCOPES, type McpSettings, type McpSettingsView } from '~~/shared/utils/mcp';

const { t } = useI18n();
const audiences = MCP_AUDIENCES;
const scopes = MCP_SCOPES;
const { data: settings, error, refresh } = await useFetch<McpSettingsView>('/api/admin/mcp');
const draft = ref<McpSettings>({ ...DEFAULT_MCP_SETTINGS, scopes: [...DEFAULT_MCP_SETTINGS.scopes] });
const saving = ref(false);
const stale = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);

watch(settings, (value) => {
  if (!value || saving.value) return;
  draft.value = { ...value.settings, scopes: [...value.settings.scopes] };
}, { immediate: true });

const validRate = computed(() =>
  Number.isInteger(draft.value.requestLimit) && draft.value.requestLimit >= 1 && draft.value.requestLimit <= 1000 &&
  Number.isInteger(draft.value.windowSeconds) && draft.value.windowSeconds >= 10 && draft.value.windowSeconds <= 3600
);
const unchanged = computed(() => {
  const current = settings.value?.settings;
  if (!current || stale.value) return true;
  return current.audience === draft.value.audience && current.requestLimit === draft.value.requestLimit &&
    current.windowSeconds === draft.value.windowSeconds && current.scopes.length === draft.value.scopes.length &&
    current.scopes.every(scope => draft.value.scopes.includes(scope));
});

async function save() {
  if (!validRate.value || !settings.value || stale.value) return;
  saving.value = true;
  message.value = null;
  try {
    const saved = await $fetch<McpSettingsView>('/api/admin/mcp', {
      method: 'PUT',
      body: { settings: draft.value, revision: settings.value.revision },
    });
    settings.value = saved;
    draft.value = { ...saved.settings, scopes: [...saved.settings.scopes] };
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
    draft.value = { ...settings.value.settings, scopes: [...settings.value.settings.scopes] };
    stale.value = false;
    message.value = null;
  }
}
</script>
