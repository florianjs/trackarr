<template>
  <section class="card" aria-labelledby="connected-apps">
    <div class="card-header flex items-center justify-between gap-3">
      <h2 id="connected-apps" class="flex items-center gap-2 text-base font-semibold text-text-primary">
        <Icon name="ph:plugs-connected" />{{ t('mcp.member.connectionsTitle') }}
      </h2>
      <span v-if="data?.restUrl || data?.url" class="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
        <a :href="REST_API_DOCS" class="inline-flex items-center gap-1.5 text-sm text-text-secondary hover:underline">
          <Icon name="ph:book-open" aria-hidden="true" />{{ t('mcp.docs.api') }}
        </a>
        <a :href="UPLOAD_CLI_DOCS" class="inline-flex items-center gap-1.5 text-sm text-text-secondary hover:underline">
          <Icon name="ph:terminal-window" aria-hidden="true" />{{ t('mcp.docs.cli') }}
        </a>
        <a v-if="data?.url" :href="MCP_DOCS" class="inline-flex items-center gap-1.5 text-sm text-text-secondary hover:underline">
          <Icon name="ph:robot" aria-hidden="true" />{{ t('mcp.docs.mcp') }}
        </a>
      </span>
    </div>

    <template v-if="data">
      <ul v-if="data.connections.length" class="divide-y divide-border">
        <li v-for="connection in data.connections" :key="connection.id" class="app">
          <McpAppMark :name="connection.clientName" />
          <div class="min-w-0 flex-1">
            <p class="break-words text-sm font-semibold text-text-primary">
              {{ connection.clientName }}
              <span class="ms-1 text-xs font-normal text-text-muted">{{ t(connection.surface === 'mcp' ? 'mcp.mcp.title' : 'mcp.api.title') }}</span>
            </p>
            <p class="mt-0.5 text-xs text-text-secondary">
              {{ connection.lastUsedAt ? t('mcp.member.lastUsed', { date: formatAge(connection.lastUsedAt) }) : t('mcp.member.neverUsed') }}
            </p>
            <ul class="mt-2.5 flex flex-wrap gap-1.5">
              <li v-for="scope in connection.scopes" :key="scope" class="scope">{{ t(`mcp.scopes.${scope}.label`) }}</li>
            </ul>
            <p class="mt-2.5 text-xs text-text-muted">{{ t('mcp.member.period', { from: formatDate(connection.createdAt), to: formatDate(connection.expiresAt) }) }}</p>
          </div>
          <button type="button" class="btn btn-secondary text-danger" :disabled="revoking === connection.id" @click="revoke(connection)">
            <Icon :name="revoking === connection.id ? 'ph:circle-notch' : 'ph:link-break'" :class="{ 'animate-spin': revoking === connection.id }" />
            {{ t('mcp.member.revoke') }}
          </button>
        </li>
      </ul>
      <div v-else class="card-body flex items-start gap-4">
        <Icon name="ph:plugs" class="mt-0.5 shrink-0 text-2xl text-text-muted" aria-hidden="true" />
        <div>
          <p class="text-sm font-medium text-text-primary">{{ t('mcp.member.empty') }}</p>
          <p class="mt-1 max-w-prose text-sm text-text-secondary">{{ t(data.restUrl || data.url ? 'mcp.member.emptyHint' : 'mcp.member.unavailable') }}</p>
        </div>
      </div>
      <p v-if="data.connections.length && !data.restUrl && !data.url" class="border-t border-border px-5 py-3 text-sm text-warning">{{ t('mcp.member.unavailable') }}</p>
      <div v-if="data.restUrl" class="address">
        <label for="integration-endpoint-rest" class="text-xs text-text-secondary">{{ t('mcp.member.restUrl') }}</label>
        <input id="integration-endpoint-rest" :value="data.restUrl" readonly dir="ltr" class="min-w-0 flex-1 bg-transparent font-mono text-xs text-text-primary" />
        <button type="button" class="tap btn-ghost rounded p-2" :aria-label="t(copied === 'rest' ? 'integrations.copied' : 'integrations.copy')" @click="copyUrl(data.restUrl, 'rest')">
          <Icon :name="copied === 'rest' ? 'ph:check' : 'ph:copy'" class="block" />
        </button>
      </div>
      <McpCaution v-if="data.url" class="mx-5 my-4" />
      <div v-if="data.url" class="address">
        <label for="integration-endpoint-mcp" class="text-xs text-text-secondary">{{ t('mcp.member.url') }}</label>
        <input id="integration-endpoint-mcp" :value="data.url" readonly dir="ltr" class="min-w-0 flex-1 bg-transparent font-mono text-xs text-text-primary" />
        <button type="button" class="tap btn-ghost rounded p-2" :aria-label="t(copied === 'mcp' ? 'integrations.copied' : 'integrations.copy')" @click="copyUrl(data.url, 'mcp')">
          <Icon :name="copied === 'mcp' ? 'ph:check' : 'ph:copy'" class="block" />
        </button>
      </div>
    </template>
    <p v-else-if="error" role="alert" class="card-body text-sm text-error">{{ t('mcp.member.loadFailed') }}</p>
    <p v-else class="card-body text-sm text-text-muted" role="status">{{ t('common.loading') }}</p>
  </section>
</template>

<script setup lang="ts">
import { MCP_DOCS, REST_API_DOCS, UPLOAD_CLI_DOCS } from '~~/shared/utils/integrationDocs';
import { formatAge } from '~/utils/format';
import { useNotificationStore } from '~/stores/notifications';
import type { McpScope } from '~~/shared/utils/mcp';

type Connection = { id: string; clientName: string; surface: 'rest' | 'mcp'; scopes: McpScope[]; createdAt: string; lastUsedAt: string | null; expiresAt: string };
type Connections = { restUrl: string | null; url?: string | null; connections: Connection[] };

const { t, locale } = useI18n();
const notifications = useNotificationStore();
const { data, error, refresh } = await useFetch<Connections>('/api/mcp/connections', { server: false });
const copied = ref<'rest' | 'mcp' | null>(null);
let copyTimer: ReturnType<typeof setTimeout>;
onBeforeUnmount(() => clearTimeout(copyTimer));
const revoking = ref<string | null>(null);

function formatDate(value: string) {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(new Date(value));
}
async function copyUrl(url: string, surface: 'rest' | 'mcp') {
  try {
    await navigator.clipboard.writeText(url);
    copied.value = surface;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copied.value = null; }, 2000);
  } catch {
    notifications.error(t('integrations.copyFailed'));
  }
}
async function revoke({ id, clientName, scopes }: Connection) {
  const prompt = t('mcp.member.revokeConfirm', { name: clientName });
  const message = scopes.includes('import.download') ? prompt + ' ' + t('mcp.consent.announcePasskey') : prompt;
  if (!await requestConfirmation(message)) return;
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

<style scoped>
.app { display:flex; align-items:flex-start; gap:14px; padding:18px var(--inset,20px) }
.scope { padding:3px 9px; border-radius:99px; font-size:12px; color:rgb(var(--ink-2)); background:rgb(var(--ink)/.06) }
.address { display:flex; align-items:center; flex-wrap:wrap; column-gap:12px; padding:10px var(--inset,20px); border-top:1px solid rgb(var(--line)); background:rgb(var(--ink)/.02) }
@media (max-width:560px) {
  .app { flex-wrap:wrap }
  .app > .btn { width:100%; justify-content:center }
  .address label { flex-basis:100% }
}
</style>
