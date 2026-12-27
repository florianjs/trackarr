<template>
  <div class="card">
    <div class="card-header">
      <div class="flex items-center gap-2">
        <Icon name="ph:robot" class="text-text-muted" />
        <h3 class="text-base font-semibold text-text-primary">{{ t('mcp.member.connectionsTitle') }}</h3>
      </div>
    </div>
    <div class="card-body space-y-4">
      <template v-if="data">
        <p v-if="endpoints.length" class="text-sm text-text-secondary">{{ t('mcp.member.description') }}</p>
        <div v-for="endpoint in endpoints" :key="endpoint.surface" class="space-y-1">
          <label :for="'integration-endpoint-' + endpoint.surface" class="text-xs text-text-muted">{{ t(endpoint.label) }}</label>
          <div class="flex flex-wrap items-center gap-2">
            <input :id="'integration-endpoint-' + endpoint.surface" :value="endpoint.url" readonly class="input min-w-0 flex-1 font-mono text-xs" />
            <button type="button" class="btn btn-secondary shrink-0" @click="copyUrl(endpoint)">
              <Icon :name="copied === endpoint.surface ? 'ph:check' : 'ph:copy'" />
              {{ copied === endpoint.surface ? t('integrations.copied') : t('integrations.copy') }}
            </button>
          </div>
        </div>
        <div v-if="data.restUrl" class="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <a :href="REST_API_DOCS" class="underline">{{ t('mcp.docs.api') }}</a>
          <a :href="UPLOAD_CLI_DOCS" class="underline">{{ t('mcp.docs.cli') }}</a>
        </div>
        <p v-if="!endpoints.length && data.connections.length" class="text-sm text-text-muted">{{ t('mcp.member.unavailable') }}</p>

        <div v-if="data.connections.length" class="border-t border-border pt-4">
          <h4 class="mb-3 text-sm font-medium text-text-primary">{{ t('mcp.member.connections') }}</h4>
          <ul class="divide-y divide-border rounded border border-border">
            <li v-for="connection in data.connections" :key="connection.id" class="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
              <div class="min-w-0">
                <p class="truncate text-sm font-medium text-text-primary">{{ connection.clientName }} <span class="ms-1 text-xs text-text-muted">{{ t(connection.surface === 'rest' ? 'mcp.api.title' : 'mcp.mcp.title') }}</span></p>
                <p class="mt-0.5 text-xs text-text-muted">
                  {{ scopesLabel(connection.scopes) }}
                  <span v-if="connection.lastUsedAt"> · {{ t('mcp.member.lastUsed', { date: formatDate(connection.lastUsedAt) }) }}</span>
                </p>
              </div>
              <button type="button" class="btn btn-secondary !py-1.5 text-danger" :disabled="revoking === connection.id" @click="revoke(connection.id)">
                <Icon :name="revoking === connection.id ? 'ph:circle-notch' : 'ph:link-break'" :class="{ 'animate-spin': revoking === connection.id }" />
                {{ t('mcp.member.revoke') }}
              </button>
            </li>
          </ul>
        </div>
        <p v-else class="rounded border border-dashed border-border px-3 py-3 text-sm text-text-muted">{{ t('mcp.member.empty') }}</p>
      </template>
      <p v-else-if="error" role="alert" class="text-sm text-error">{{ t('mcp.member.loadFailed') }}</p>
      <span v-else class="text-xs text-text-muted">{{ t('common.loading') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { REST_API_DOCS, UPLOAD_CLI_DOCS } from '~~/shared/utils/integrationDocs';
import { useNotificationStore } from '~/stores/notifications';
import type { McpScope } from '~~/shared/utils/mcp';

type Endpoint = { surface: 'rest' | 'mcp'; url: string; label: string };
type Connection = { id: string; clientName: string; surface: Endpoint['surface']; scopes: McpScope[]; createdAt: string; lastUsedAt: string | null };
type Connections = { url: string | null; restUrl: string | null; connections: Connection[] };

const { t, locale } = useI18n();
const notifications = useNotificationStore();
const { data, error, refresh } = await useFetch<Connections>('/api/mcp/connections', { server: false });
const endpoints = computed(() => {
  const values: Endpoint[] = [];
  if (data.value?.restUrl) values.push({ surface: 'rest', url: data.value.restUrl, label: 'mcp.member.restUrl' });
  if (data.value?.url) values.push({ surface: 'mcp', url: data.value.url, label: 'mcp.member.url' });
  return values;
});
const copied = ref<Endpoint['surface'] | null>(null);
let copyTimer: ReturnType<typeof setTimeout>;
onBeforeUnmount(() => clearTimeout(copyTimer));
const revoking = ref<string | null>(null);

function formatDate(value: string) {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
function scopesLabel(scopes: McpScope[]) {
  return scopes.map(scope => t(`mcp.scopes.${scope}.label`)).join(', ');
}
async function copyUrl(endpoint: Endpoint) {
  try {
    await navigator.clipboard.writeText(endpoint.url);
    copied.value = endpoint.surface;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copied.value = null; }, 2000);
  } catch {
    notifications.error(t('integrations.copyFailed'));
  }
}
async function revoke(id: string) {
  if (!await requestConfirmation(t('mcp.member.revokeConfirm'))) return;
  revoking.value = id;
  try {
    await $fetch(`/api/mcp/connections/${id}`, { method: 'DELETE' });
    await refresh();
    notifications.success(t('mcp.member.revoked'));
  } catch {
    notifications.error(t('mcp.member.revokeFailed'));
  } finally {
    revoking.value = null;
  }
}
</script>
