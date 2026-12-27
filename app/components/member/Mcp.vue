<template>
  <div class="card">
    <div class="card-header">
      <div class="flex items-center gap-2">
        <Icon name="ph:robot" class="text-text-muted" />
        <h3 class="text-base font-semibold text-text-primary">{{ t('mcp.member.title') }}</h3>
      </div>
    </div>
    <div class="card-body space-y-4">
      <template v-if="data">
        <template v-if="data.available">
          <p class="text-sm text-text-secondary">{{ t('mcp.member.description') }}</p>
          <div class="flex flex-wrap items-center gap-2">
            <input :value="data.url" readonly class="input min-w-0 flex-1 font-mono text-xs" :aria-label="t('mcp.member.url')" />
            <button type="button" class="btn btn-secondary shrink-0" @click="copyUrl">
              <Icon :name="copied ? 'ph:check' : 'ph:copy'" />
              {{ copied ? t('integrations.copied') : t('integrations.copy') }}
            </button>
          </div>
        </template>
        <p v-else class="text-sm text-text-muted">{{ t('mcp.member.unavailable') }}</p>

        <div v-if="data.connections.length" class="border-t border-border pt-4">
          <h4 class="mb-3 text-sm font-medium text-text-primary">{{ t('mcp.member.connections') }}</h4>
          <ul class="divide-y divide-border rounded border border-border">
            <li v-for="connection in data.connections" :key="connection.id" class="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
              <div class="min-w-0">
                <p class="truncate text-sm font-medium text-text-primary">{{ connection.clientName }}</p>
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
import { useNotificationStore } from '~/stores/notifications';

type Scope = 'catalog.read' | 'uploads.read';
type Connection = { id: string; clientName: string; scopes: Scope[]; createdAt: string; lastUsedAt: string | null };
type Connections = { available: boolean; url: string | null; connections: Connection[] };

const { t, locale } = useI18n();
const notifications = useNotificationStore();
const { data, error, refresh } = await useFetch<Connections>('/api/mcp/connections', { server: false });
const copied = ref(false);
const revoking = ref<string | null>(null);

function formatDate(value: string) {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
function scopesLabel(scopes: Scope[]) {
  return scopes.map(scope => t(`mcp.scopes.${scope}.label`)).join(', ');
}
async function copyUrl() {
  if (!data.value?.url) return;
  try {
    await navigator.clipboard.writeText(data.value.url);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 2000);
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
