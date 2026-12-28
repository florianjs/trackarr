<template>
  <section class="card" :aria-label="t(panel === 'config' ? 'mcp.activity.stats' : panel === 'accounts' ? 'mcp.activity.accounts' : 'mcp.activity.journal')">
    <template v-if="panel === 'config'">
      <p v-if="error" role="alert" class="card-body text-sm text-error">{{ t('mcp.activity.unavailable') }}</p>
      <p v-else-if="data?.stats && !data.stats.total" class="card-body flex items-center gap-3 text-sm text-text-secondary">
        <Icon name="ph:pulse" class="shrink-0 text-xl" />{{ t('mcp.activity.quiet') }}
      </p>
      <template v-else-if="data?.stats">
        <dl class="figures">
          <div v-for="stat in stats" :key="stat.id" :class="{ alert: data.stats[stat.id] && (stat.id === 'errors' || stat.id === 'limited') }">
            <dd>{{ number.format(data.stats[stat.id]) }}<small v-if="stat.id === 'avgMs'"> ms</small></dd>
            <dt>{{ t(stat.label) }}</dt>
          </div>
        </dl>
        <p class="period">{{ t('mcp.activity.period') }}</p>
      </template>
    </template>

    <template v-else>
      <div class="toolbar">
        <form v-if="panel === 'accounts'" class="flex min-w-0 flex-1 gap-2" @submit.prevent="findAccounts">
          <input v-model="search" type="search" maxlength="64" class="input min-w-0 max-w-sm flex-1"
            :aria-label="t('mcp.activity.search')" :placeholder="t('mcp.activity.search')" />
          <button type="submit" class="btn btn-secondary">{{ t('mcp.activity.find') }}</button>
        </form>
        <p v-else class="min-w-0 flex-1 text-sm text-text-secondary">{{ t('mcp.activity.retention') }}</p>
        <button type="button" class="btn btn-ghost shrink-0" :aria-label="t('common.refresh')" @click="refresh()">
          <Icon name="ph:arrows-clockwise" :class="{ 'animate-spin': pending }" />
        </button>
      </div>

      <p v-if="error" role="alert" class="card-body text-sm text-error">{{ t('mcp.activity.unavailable') }}</p>
      <p v-else-if="pending && !data" class="card-body text-sm text-text-muted" role="status">{{ t('common.loading') }}</p>
      <table v-else-if="panel === 'accounts' && data?.accounts.length" class="rows">
        <thead><tr>
          <th scope="col">{{ t('common.user') }}</th><th scope="col">{{ t('mcp.member.connections') }}</th>
          <th scope="col">{{ t('mcp.activity.requests') }}</th><th scope="col">{{ t('mcp.activity.overLimit') }}</th>
          <th scope="col">{{ t('mcp.activity.lastRequest') }}</th><th scope="col"><span class="sr-only">{{ t('common.actions') }}</span></th>
        </tr></thead>
        <tbody>
          <tr v-for="account in data.accounts" :key="account.id">
            <td class="lead"><span class="flex min-w-0 items-center gap-3">
              <UserAvatar :name="account.username" />
              <NuxtLink :to="'/users/' + account.id" class="min-w-0 truncate font-semibold hover:underline">{{ account.username }}</NuxtLink>
              <span v-if="account.blocked" class="inline-flex items-center gap-1 text-xs font-medium text-danger"><Icon name="ph:prohibit" />{{ t('mcp.activity.blocked') }}</span>
            </span></td>
            <td :data-label="t('mcp.member.connections')">{{ number.format(account.connections) }}</td>
            <td :data-label="t('mcp.activity.requests')">{{ number.format(account.requests ?? 0) }}</td>
            <td :data-label="t('mcp.activity.overLimit')" :class="{ 'text-warning': account.limited }">{{ number.format(account.limited ?? 0) }}</td>
            <td :data-label="t('mcp.activity.lastRequest')" :title="formatDate(account.lastUsedAt)">{{ account.lastUsedAt ? formatAge(account.lastUsedAt) : t('mcp.activity.never') }}</td>
            <td class="end"><button type="button" class="btn btn-secondary" :class="{ 'text-danger': !account.blocked }"
              :disabled="changing !== null" @click="toggleBlock(account)">{{ t(account.blocked ? 'mcp.activity.unblock' : 'mcp.activity.block') }}</button></td>
          </tr>
        </tbody>
      </table>
      <table v-else-if="panel === 'logs' && data?.logs.length" class="rows log">
        <thead><tr>
          <th scope="col">{{ t('mcp.activity.operation') }}</th><th scope="col">{{ t('mcp.activity.result') }}</th>
          <th scope="col">{{ t('common.user') }}</th><th scope="col">{{ t('mcp.activity.client') }}</th>
          <th scope="col">{{ t('mcp.activity.duration') }}</th><th scope="col">{{ t('mcp.activity.date') }}</th>
        </tr></thead>
        <tbody>
          <tr v-for="(log, index) in data.logs" :key="log.at + ':' + index">
            <td class="lead font-medium">{{ operationName(log) }}</td>
            <td :data-label="t('mcp.activity.result')"><span class="inline-flex items-center gap-1.5" :class="outcomes[log.outcome].tone"><Icon :name="outcomes[log.outcome].icon" />{{ t('mcp.activity.outcome.' + log.outcome) }}</span></td>
            <td :data-label="t('common.user')">{{ log.username ?? '-' }}</td>
            <td :data-label="t('mcp.activity.client')">
              {{ clientName(log.clientId) }}
              <span class="text-xs text-text-muted">{{ t(log.surface === 'mcp' ? 'mcp.mcp.title' : 'mcp.api.title') }}</span>
            </td>
            <td :data-label="t('mcp.activity.duration')">{{ number.format(log.durationMs) }} ms</td>
            <td :data-label="t('mcp.activity.date')" :title="formatDate(log.at)">{{ formatAge(log.at) }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else class="card-body py-10 text-center text-sm text-text-secondary">{{ t(panel === 'logs' ? 'mcp.activity.noLogs' : submitted ? 'mcp.activity.noAccounts' : 'mcp.activity.noneYet') }}</p>

      <div v-if="!error && (page > 0 || currentCount >= pageSize)" class="flex items-center justify-between gap-2 border-t border-border px-5 py-3">
        <button type="button" class="btn btn-secondary" :disabled="page === 0 || pending" @click="page--">{{ t('mcp.activity.previous') }}</button>
        <button type="button" class="btn btn-secondary" :disabled="currentCount < pageSize || pending" @click="page++">{{ t('mcp.activity.next') }}</button>
      </div>
      <p v-if="blockError" role="alert" class="px-5 pb-4 text-sm text-error">{{ t('mcp.api.saveFailed') }}</p>
    </template>
  </section>
</template>

<script setup lang="ts">
import { formatAge } from '~/utils/format';

type Account = { id: string; username: string; connections: number; requests: number | null; limited: number | null; blocked: boolean; lastUsedAt: string | null };
type Stat = 'total' | 'reads' | 'writes' | 'errors' | 'limited' | 'avgMs' | 'accounts';
type Activity = {
  stats: Record<Stat, number> | null;
  accounts: Account[];
  logs: { at: string; username: string | null; clientId: string; tool?: string; surface?: 'rest' | 'mcp'; kind?: 'read' | 'write' | 'other'; durationMs: number; outcome: 'ok' | 'error' | 'limited' }[];
};
const props = defineProps<{ panel: 'config' | 'accounts' | 'logs'; clients?: { id: string; name: string }[] }>();
const { t, locale } = useI18n();
const number = computed(() => new Intl.NumberFormat(locale.value));
const outcomes = {
  ok: { icon: 'ph:check-circle', tone: 'text-success' },
  error: { icon: 'ph:x-circle', tone: 'text-danger' },
  limited: { icon: 'ph:hourglass-medium', tone: 'text-warning' },
};
const stats: { id: Stat; label: string }[] = [
  { id: 'total', label: 'mcp.activity.requests' },
  { id: 'accounts', label: 'mcp.activity.activeAccounts' },
  { id: 'reads', label: 'mcp.activity.kind.read' },
  { id: 'writes', label: 'mcp.activity.kind.write' },
  { id: 'avgMs', label: 'mcp.activity.average' },
  { id: 'limited', label: 'mcp.activity.overLimit' },
  { id: 'errors', label: 'mcp.activity.errors' },
];
const operations = [
  'search_catalog', 'get_release', 'get_release_download_link', 'list_my_uploads',
  'get_import_config', 'match_import_releases', 'download_import_torrent',
  'search_import_metadata', 'upload_release',
];
const operationName = (log: Activity['logs'][number]) => log.tool && operations.includes(log.tool)
  ? t('mcp.operations.' + log.tool)
  : log.kind ? t('mcp.activity.kind.' + log.kind) : '-';
const clientName = (id: string) => props.clients?.find(client => client.id === id)?.name ?? id;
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
  return value ? new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : undefined;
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

<style scoped>
.figures { display:grid; grid-template-columns:1.5fr repeat(4,1fr) }
.figures > div { padding:20px var(--inset) }
.figures > div + div { border-inline-start:1px solid rgb(var(--line)) }
dd { font:600 24px/1.2 var(--display); letter-spacing:-.03em; font-variant-numeric:tabular-nums }
.figures > div:first-child dd { font-size:34px; line-height:.85; color:var(--site-tone) }
dd small { font-size:14px; font-weight:500; color:rgb(var(--ink-2)) }
dt { margin-top:5px; font-size:12px; line-height:1.4; color:rgb(var(--ink-2)) }
.period { padding:10px var(--inset); border-top:1px solid rgb(var(--line)); font-size:12px; color:rgb(var(--ink-2)) }
.alert dd { color:rgb(var(--leech)) }
.toolbar { display:flex; align-items:center; gap:12px; padding:14px var(--inset); border-bottom:1px solid rgb(var(--line)) }
.rows { width:100%; font-size:13px; font-variant-numeric:tabular-nums }
th { padding:10px 12px; text-align:start; font-size:12px; font-weight:500; color:rgb(var(--ink-2)) }
td { padding:12px; color:rgb(var(--ink-2)); border-top:1px solid rgb(var(--line)) }
:is(th,td):first-child { padding-inline-start:var(--inset) }
:is(th,td):last-child { padding-inline-end:var(--inset) }
.lead { color:rgb(var(--ink)) }
.end { text-align:end }
tbody tr:hover { background:rgb(var(--ink)/.02) }
@media (max-width:760px) {
  .figures { grid-template-columns:1fr 1fr }
  .figures > div:first-child { grid-column:1/-1 }
  .figures > div + div { border-top:1px solid rgb(var(--line)) }
  .figures > div:nth-child(even) { border-inline-start:0 }
  .rows,.rows tbody { display:block }
  .rows thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
  .rows tr { display:grid; gap:7px; padding:15px var(--inset) }
  .rows tr + tr { border-top:1px solid rgb(var(--line)) }
  .rows td { display:flex; justify-content:space-between; gap:16px; padding:0; border:0; text-align:end }
  .rows .lead { font-size:14px; text-align:start }
  .rows td[data-label]::before { content:attr(data-label); color:rgb(var(--ink-3)); text-align:start }
  /* A log line reads as pairs, without its labels */
  .log tr { grid-template-columns:1fr auto; gap:5px 14px }
  .log td:nth-child(even) { justify-content:flex-end }
  .log td[data-label]::before { content:none }
  .rows .end .btn { width:100%; margin-top:5px; justify-content:center }
}
</style>
