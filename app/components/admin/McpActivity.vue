<template>
  <section class="card">
    <div class="card-header">
      <div class="flex items-center justify-between gap-3">
        <h3 class="flex items-center gap-2 text-sm font-medium">
          <Icon :name="heading.icon" class="text-text-muted" />{{ t(heading.label) }}
        </h3>
        <button type="button" class="btn btn-ghost shrink-0" :aria-label="t('common.refresh')" @click="refresh()">
          <Icon name="ph:arrows-clockwise" :class="{ 'animate-spin': pending }" />
        </button>
      </div>
    </div>
    <div class="card-body">
      <form v-if="panel === 'accounts'" class="mb-4 flex flex-wrap items-center gap-2" @submit.prevent="findAccounts">
        <input v-model="search" type="search" maxlength="64" class="input min-w-0 flex-1"
          :aria-label="t('mcp.activity.search')" :placeholder="t('mcp.activity.search')" />
        <button type="submit" class="btn btn-secondary"><Icon name="ph:magnifying-glass" />{{ t('mcp.activity.find') }}</button>
      </form>

      <p v-if="error" role="alert" class="text-sm text-error">{{ t('mcp.activity.unavailable') }}</p>
      <p v-else-if="pending" class="text-xs text-text-muted">{{ t('common.loading') }}</p>
      <div v-else-if="panel === 'config' && data?.stats" class="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div v-for="stat in stats" :key="stat.id" class="bg-bg-tertiary border border-border rounded-lg p-4">
          <p class="mb-1 text-xs font-medium text-text-muted">{{ t(stat.label) }}</p>
          <p class="text-2xl font-bold">{{ number.format(data.stats[stat.id]) }}<span v-if="stat.id === 'avgMs'" class="text-sm text-text-muted"> ms</span></p>
        </div>
      </div>
      <template v-else-if="panel === 'accounts'">
        <div v-if="data?.accounts.length" class="overflow-x-auto">
          <table class="w-full text-start text-sm">
            <thead class="border-b border-border text-start text-xs text-text-muted">
              <tr><th class="p-2 text-start">{{ t('common.user') }}</th><th class="p-2 text-start">{{ t('mcp.member.connections') }}</th>
                <th class="p-2 text-start">{{ t('admin.torznabUsers.requests') }}</th><th class="p-2 text-start">{{ t('mcp.activity.outcome.limited') }}</th>
                <th class="p-2 text-start">{{ t('mcp.activity.lastRequest') }}</th><th class="p-2 text-end">{{ t('common.actions') }}</th></tr>
            </thead>
            <tbody>
              <tr v-for="account in data.accounts" :key="account.id" class="border-b border-border/50">
                <td class="p-2"><NuxtLink :to="'/users/' + account.id" class="font-medium hover:underline">{{ account.username }}</NuxtLink>
                  <span v-if="account.blocked" class="ms-2 rounded bg-danger/15 px-1.5 py-0.5 text-xs text-danger">{{ t('mcp.activity.blocked') }}</span>
                </td>
                <td class="p-2">{{ number.format(account.connections) }}</td>
                <td class="p-2">{{ account.requests === null ? '—' : number.format(account.requests) }}</td>
                <td class="p-2">{{ account.limited === null ? '—' : number.format(account.limited) }}</td>
                <td class="p-2 text-text-muted">{{ formatDate(account.lastUsedAt) }}</td>
                <td class="p-2 text-end"><button type="button" class="btn btn-secondary !py-1.5 text-xs"
                  :disabled="changing !== null" @click="toggleBlock(account)">
                  {{ t(account.blocked ? 'mcp.activity.unblock' : 'mcp.activity.block') }}
                </button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="text-sm text-text-muted">{{ t('mcp.activity.noAccounts') }}</p>
      </template>
      <template v-else>
        <p v-if="data?.logs.length" class="mb-3 text-xs text-text-muted">{{ t('mcp.activity.retention') }}</p>
        <div v-if="data?.logs.length" class="overflow-x-auto">
          <table class="w-full text-start text-sm">
            <thead class="border-b border-border text-xs text-text-muted">
              <tr><th class="p-2 text-start">{{ t('mcp.activity.date') }}</th><th class="p-2 text-start">{{ t('common.user') }}</th>
                <th class="p-2 text-start">{{ t('mcp.activity.client') }}</th><th class="p-2 text-start">{{ t('mcp.activity.operation') }}</th>
                <th class="p-2 text-start">{{ t('mcp.activity.result') }}</th></tr>
            </thead>
            <tbody>
              <tr v-for="(log, index) in data.logs" :key="log.at + ':' + index" class="border-b border-border/50">
                <td class="whitespace-nowrap p-2 text-text-muted">{{ formatDate(log.at) }}</td>
                <td class="p-2">{{ log.username ?? '—' }}</td>
                <td class="p-2 text-xs text-text-muted">{{ log.clientId }} · {{ t(log.surface === 'rest' ? 'mcp.api.title' : 'mcp.mcp.title') }}</td>
                <td class="p-2">{{ t('mcp.activity.kind.' + log.kind) }}</td>
                <td class="p-2">{{ t('mcp.activity.outcome.' + log.outcome) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="text-sm text-text-muted">{{ t('mcp.activity.noLogs') }}</p>
      </template>
      <div v-if="!error && panel !== 'config' && (page > 0 || currentCount >= pageSize)"
        class="mt-4 flex items-center justify-between gap-2">
        <button type="button" class="btn btn-secondary" :disabled="page === 0 || pending" @click="page--">{{ t('mcp.activity.previous') }}</button>
        <button type="button" class="btn btn-secondary" :disabled="currentCount < pageSize || pending" @click="page++">{{ t('mcp.activity.next') }}</button>
      </div>
      <p v-if="blockError" role="alert" class="mt-3 text-sm text-error">{{ t('mcp.admin.saveFailed') }}</p>
    </div>
  </section>
</template>

<script setup lang="ts">
type Account = { id: string; username: string; connections: number; requests: number | null; limited: number | null; blocked: boolean; lastUsedAt: string | null };
type Stat = 'total' | 'reads' | 'writes' | 'errors' | 'limited' | 'avgMs' | 'accounts';
type Activity = {
  stats: Record<Stat, number> | null;
  accounts: Account[];
  logs: { at: string; username: string | null; clientId: string; surface: 'rest' | 'mcp'; kind: 'read' | 'write' | 'other'; outcome: 'ok' | 'error' | 'limited' }[];
};
const props = defineProps<{ panel: 'config' | 'accounts' | 'logs' }>();
const { t, locale } = useI18n();
const number = computed(() => new Intl.NumberFormat(locale.value));
const headings = {
  config: { label: 'mcp.activity.stats', icon: 'ph:chart-bar' },
  accounts: { label: 'mcp.activity.accounts', icon: 'ph:users' },
  logs: { label: 'mcp.activity.journal', icon: 'ph:list-bullets' },
};
const heading = computed(() => headings[props.panel]);
const stats: { id: Stat; label: string }[] = [
  { id: 'total', label: 'admin.torznabStats.totalRequests' },
  { id: 'accounts', label: 'mcp.activity.accounts' },
  { id: 'reads', label: 'mcp.activity.kind.read' },
  { id: 'writes', label: 'mcp.activity.kind.write' },
  { id: 'avgMs', label: 'admin.torznabStats.avgResponseTime' },
  { id: 'errors', label: 'admin.torznabStats.errors' },
  { id: 'limited', label: 'mcp.activity.outcome.limited' },
];
const pageSize = 25;
const page = ref(0);
const search = ref('');
const submitted = ref('');
const query = computed(() => ({ panel: props.panel, offset: page.value * pageSize, limit: pageSize, search: submitted.value }));
const { data, pending, error, refresh } = await useFetch<Activity>('/api/admin/mcp/activity', { query });
const changing = ref<string | null>(null);
const blockError = ref(false);
const currentCount = computed(() => props.panel === 'accounts' ? data.value?.accounts.length ?? 0 : data.value?.logs.length ?? 0);
watch(() => props.panel, () => { page.value = 0; submitted.value = ''; search.value = ''; });
function findAccounts() {
  page.value = 0;
  submitted.value = search.value.trim();
}
function formatDate(value: string | null) {
  return value ? new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
}
async function toggleBlock(account: Account) {
  const blocked = !account.blocked;
  if (!await requestConfirmation(t(blocked ? 'mcp.activity.confirmBlock' : 'mcp.activity.confirmUnblock', { name: account.username }))) return;
  changing.value = account.id;
  blockError.value = false;
  try {
    await $fetch('/api/admin/mcp/accounts/' + encodeURIComponent(account.id), { method: 'PUT', body: { blocked } });
    await refresh();
  } catch {
    blockError.value = true;
  } finally {
    changing.value = null;
  }
}
</script>
