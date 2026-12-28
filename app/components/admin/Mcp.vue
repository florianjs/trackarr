<template>
  <div class="mcp-admin space-y-6">
    <McpCaution />
    <section class="card overflow-hidden" aria-labelledby="mcp-status">
      <div class="status" :class="{ live: enabled }">
        <span class="emblem"><Icon name="ph:robot" /></span>
        <div class="min-w-0 flex-1">
          <h3 id="mcp-status" class="panel-title">{{ t(enabled ? 'common.enabled' : 'common.disabled') }}</h3>
          <p class="mt-1 max-w-prose text-sm text-text-secondary">{{ t('mcp.mcp.description') }}</p>
        </div>
        <ToggleSwitch
          v-model="enabled"
          :aria-label="t('mcp.mcp.status.label')"
          :disabled="saving || (!canEnable && !enabled)"
        />
      </div>

      <div class="card-body space-y-5">
        <p v-if="error" role="alert" class="text-sm text-error">
          {{ t('mcp.mcp.unavailable') }}
        </p>
        <p v-else-if="!settings?.settings.apiEnabled" role="status" class="text-sm text-warning">
          {{ t('mcp.mcp.requiresApi') }}
        </p>
        <p v-else-if="!settings.configured" role="status" class="text-sm text-warning">
          {{ t('mcp.mcp.needsConfiguration') }}
        </p>

        <template v-else>
          <div v-if="settings.endpoint" class="address">
            <label for="mcp-endpoint" class="text-xs text-text-secondary">{{ t('mcp.member.url') }}</label>
            <input id="mcp-endpoint" :value="settings.endpoint" readonly dir="ltr" class="min-w-0 flex-1 bg-transparent font-mono text-xs text-text-primary" />
            <button type="button" class="tap btn-ghost rounded p-2" :aria-label="t(copied ? 'integrations.copied' : 'integrations.copy')" @click="copy">
              <Icon :name="copied ? 'ph:check' : 'ph:copy'" class="block" />
            </button>
          </div>

          <div class="text-sm text-text-secondary">
            <a :href="mcpDocs" class="inline-flex items-center gap-1.5 underline underline-offset-2">
              <Icon name="ph:book-open" aria-hidden="true" />{{ t('mcp.docs.mcp') }}
            </a>
          </div>
        </template>

        <div class="flex flex-wrap gap-2">
          <NuxtLink :to="{ path: '/admin/integrations', query: { section: 'api', tab: 'config' } }" class="btn btn-secondary">
            <Icon name="ph:brackets-curly" />{{ t('mcp.api.title') }}
          </NuxtLink>
          <button type="button" class="btn btn-primary" :disabled="saving || !changed || (!canEnable && enabled)" @click="save">
            <Icon v-if="saving" name="ph:circle-notch" class="animate-spin" />
            {{ saving ? t('common.saving') : t('common.saveChanges') }}
          </button>
        </div>
        <p v-if="message" :role="message.ok ? 'status' : 'alert'" class="text-sm" :class="message.ok ? 'text-success' : 'text-error'">{{ message.text }}</p>
      </div>
    </section>

    <section class="card">
      <div class="card-body space-y-2">
        <h3 class="panel-title">{{ t('mcp.api.capabilities.label') }}</h3>
        <p class="max-w-prose text-sm text-text-secondary">{{ t('mcp.api.capabilities.description') }}</p>
        <p class="text-xs text-text-muted">{{ t('mcp.mcp.usesApi') }}</p>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { MCP_DOCS } from '~~/shared/utils/integrationDocs';
import type { McpSettingsView } from '~~/shared/utils/mcp';

const { t } = useI18n();
const { data: settings, error, refresh } = await useFetch<McpSettingsView>('/api/admin/mcp');
const enabled = ref(false);
const saving = ref(false);
const copied = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);
let copiedTimer: ReturnType<typeof setTimeout>;
onBeforeUnmount(() => clearTimeout(copiedTimer));

watch(settings, value => {
  if (value && !saving.value) enabled.value = value.settings.mcpEnabled === true;
}, { immediate: true, flush: 'sync' });

const canEnable = computed(() => Boolean(settings.value?.configured && settings.value.settings.apiEnabled));
const changed = computed(() => Boolean(settings.value) && enabled.value !== (settings.value?.settings.mcpEnabled === true));
const mcpDocs = MCP_DOCS;

async function copy() {
  if (!settings.value?.endpoint) return;
  try {
    await navigator.clipboard.writeText(settings.value.endpoint);
    copied.value = true;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => { copied.value = false; }, 2000);
  } catch {
    message.value = { ok: false, text: t('integrations.copyFailed') };
  }
}

async function save() {
  if (!settings.value || !changed.value || (enabled.value && !canEnable.value)) return;
  const { settings: current, revision } = settings.value;
  const nextEnabled = enabled.value;
  saving.value = true;
  message.value = null;
  try {
    if (nextEnabled && !await requestConfirmation(t('mcp.caution.confirmEnable'))) {
      enabled.value = settings.value?.settings.mcpEnabled === true;
      return;
    }
    const updated = await $fetch<McpSettingsView>('/api/admin/mcp', {
      method: 'PUT',
      body: { settings: { ...current, mcpEnabled: nextEnabled }, revision },
    });
    settings.value = updated;
    enabled.value = updated.settings.mcpEnabled === true;
    message.value = { ok: true, text: t('mcp.mcp.saved') };
  } catch (failure) {
    const stale = (failure as { statusCode?: number }).statusCode === 409;
    message.value = { ok: false, text: t(stale ? 'mcp.mcp.conflict' : 'mcp.mcp.saveFailed') };
    if (stale) await refresh();
  } finally {
    saving.value = false;
  }
}

</script>

<style scoped>
.status { display:flex; align-items:center; gap:18px; padding:24px var(--inset) }
.emblem { display:grid; place-items:center; flex:none; width:52px; height:52px; border-radius:14px; font-size:26px; color:rgb(var(--ink-3)); background:rgb(var(--ink)/.06) }
.live .emblem { color:rgb(var(--surface)); background:var(--site-tone) }
.address { display:flex; align-items:center; gap:8px; padding:8px 10px; border:1px solid rgb(var(--line)); border-radius:var(--room-radius,10px); background:rgb(var(--bg)/.45) }
.address label { flex:none; color:rgb(var(--ink-2)) }
@media (max-width:640px) { .status { flex-wrap:wrap; gap:14px }.emblem { width:42px; height:42px; font-size:21px }.address { align-items:flex-start; flex-wrap:wrap }.address input { width:100% }.address button { margin-inline-start:auto } }
</style>
