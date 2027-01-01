<template>
  <div id="catalogue">
    <div class="catalog-heading">
      <h1>{{ t('torrents.list.title') }}</h1>
      <span class="total" aria-live="polite">
        <span aria-hidden="true">{{ pagination.total.toLocaleString(locale) }}</span>
        <span class="sr-only">{{ t('torrents.list.indexedCount', { count: pagination.total }, pagination.total) }}</span>
      </span>
      <NuxtLink to="/upload" class="btn btn-primary ms-auto">
        <Icon name="ph:upload-simple-bold" aria-hidden="true" />{{ t('torrents.list.upload') }}
      </NuxtLink>
    </div>

    <ReseedCalls />
    <div class="categories" role="group" :aria-label="t('sidebar.categories')">
      <button v-for="cat in [{ id: '', name: t('sidebar.allTorrents') }, ...topCategories]" :key="cat.id"
        type="button" :aria-pressed="activeTop === cat.id" @click="setFilters({ categoryId: cat.id || undefined })">
        <Icon :name="cat.id ? categoryIcon(cat.name) : 'ph:squares-four-fill'" aria-hidden="true" />{{ cat.name }}
      </button>
    </div>
    <div v-if="subcategories.length" class="flex flex-wrap gap-2 mt-4">
      <button v-for="sub in subcategories" :key="sub.id" type="button" :aria-pressed="categoryId === sub.id"
        class="btn btn-secondary text-xs aria-pressed:!border-current"
        @click="setFilters({ categoryId: categoryId === sub.id ? activeTop : sub.id })">{{ sub.path }}</button>
    </div>

    <div class="tools">
      <label class="search">
        <Icon name="ph:magnifying-glass" aria-hidden="true" />
        <input v-model="search" type="search" maxlength="255" class="input w-full !ps-10"
          :aria-label="t('torrents.list.searchPlaceholder')" :placeholder="t('torrents.list.searchPlaceholder')" />
      </label>
      <button type="button" class="queue filters" :aria-expanded="panel" aria-controls="catalog-filters"
        :aria-label="t('torrents.list.filters')" :title="t('torrents.list.filters')" :class="{ active: activeCount }" @click="panel = !panel">
        <Icon name="ph:faders-horizontal" /><span>{{ t('torrents.list.filters') }}</span>
        <b v-if="activeCount">{{ activeCount }}</b>
      </button>
      <button v-if="isStaff" type="button" class="queue" :aria-pressed="pendingOnly" :title="t('torrents.list.pendingOnly')"
        :aria-label="t('torrents.list.pendingOnly')" @click="setFilters({ pending: pendingOnly ? undefined : '1' })">
        <Icon name="ph:hourglass-medium" /><span>{{ t('torrents.table.pending') }}</span>
      </button>
      <label class="order">
        <Icon name="ph:sort-ascending" aria-hidden="true" />
        <select v-model="sort" class="input !ps-10" :aria-label="t('torrents.list.sort')">
          <option v-for="value in sortOptions" :key="value" :value="value">{{ sortLabel(value) }}</option>
        </select>
      </label>
      <ListPagination v-model:page="page" compact :pages="pagination.pages" />
    </div>

    <CatalogFilters v-if="panel" id="catalog-filters" :current="current" @apply="applyPreset" @reset="clearFilters" />

    <div v-if="canMerge && selected.length" class="bulk flex flex-wrap items-center gap-2 text-xs">
        <span class="me-auto text-text-muted num">{{ t('torrents.list.selected', { count: selected.length }) }}</span>
        <template v-if="mergeable">
          <select v-model="mergeMain" class="input !py-1 text-xs w-auto max-w-64" :aria-label="t('torrents.list.mergeTitle')" :title="t('torrents.list.mergeTitle')">
            <option v-for="row in selectedRows" :key="row.infoHash" :value="row.infoHash">{{ row.name }}</option>
          </select>
          <button type="button" class="btn btn-secondary text-xs" :disabled="bulkBusy" @click="runBulk({ action: 'merge', main: mergeMain })">
            <Icon name="ph:git-merge" aria-hidden="true" />{{ t('torrents.list.merge') }}
          </button>
        </template>
        <button v-if="selectedRows.some(row => row.mergeGroup)" type="button" class="btn btn-secondary text-xs" :disabled="bulkBusy"
          @click="runBulk({ action: 'unmerge' })">
          <Icon name="ph:git-fork" aria-hidden="true" />{{ t('torrents.list.unmerge') }}
        </button>
        <button v-if="user?.isAdmin" type="button" class="btn btn-secondary text-xs" :disabled="bulkBusy || !selectedRows.length"
          @click="transferRows = selectedRows">
          <Icon name="ph:user-switch" aria-hidden="true" />{{ t('torrents.transfer.action') }}
        </button>
        <template v-if="isStaff">
        <button type="button" class="btn btn-secondary text-xs" :disabled="bulkBusy" @click="runBulk({ action: 'approve' })">
          <Icon name="ph:check" aria-hidden="true" />{{ t('common.approve') }}
        </button>
        <select v-model="bulkCategory" class="input !py-1 text-xs w-auto" :aria-label="t('torrents.list.moveTo')">
          <option value="" disabled>{{ t('torrents.list.moveTo') }}</option>
          <option v-for="c in flatCategories" :key="c.id" :value="c.id">{{ c.path }}</option>
        </select>
        <button
          type="button"
          class="btn btn-secondary text-xs"
          :disabled="bulkBusy || !bulkCategory"
          @click="runBulk({ action: 'category', categoryId: bulkCategory })"
        >
          {{ t('torrents.list.applyCategory') }}
        </button>
        <button type="button" class="btn btn-secondary text-xs hover:!text-danger" :disabled="bulkBusy" @click="bulkDelete">
          <Icon name="ph:trash" aria-hidden="true" />{{ t('common.delete') }}
        </button>
        </template>
        <button type="button" class="btn btn-ghost text-xs" @click="selected = []">{{ t('torrents.list.clearSelection') }}</button>
    </div>

    <TransferTorrentModal v-if="user?.isAdmin && transferRows.length" :torrents="transferRows"
      @close="transferRows = []" @saved="onTransferred" />

    <!-- Results -->
    <div :aria-busy="pending" :inert="pending" class="transition-opacity aria-busy:opacity-60">
      <div v-if="error" class="card p-8 text-center">
        <button class="btn btn-secondary" @click="refresh()">{{ t('torrents.list.retry') }}</button>
        <button v-if="filtered" class="btn btn-ghost" @click="clearFilters">{{ t('torrents.list.resetFilters') }}</button>
      </div>
      <div v-else-if="torrents.length" class="card overflow-hidden">
        <TorrentTable
          v-model:sort="sort"
          :torrents="torrents"
          :categories="flatCategories"
          :can-delete="isStaff"
          :selectable="canMerge"
          v-model:selected="selected"
          @deleted="onDeleted"
          @approved="() => refresh()"
        />
      </div>
      <div v-else class="p-10 text-center">
        <p class="text-sm text-text-primary">
          {{ filtered ? t('torrents.list.noMatch') : t('torrents.list.noResults') }}
        </p>
        <div class="mt-4 flex justify-center gap-2">
          <button v-if="filtered" type="button" class="btn btn-secondary" @click="clearFilters">
            {{ t('torrents.list.resetFilters') }}
          </button>
          <NuxtLink v-else to="/upload" class="btn btn-primary">
            {{ t('torrents.list.upload') }}
          </NuxtLink>
        </div>
      </div>

    </div>
    <div v-if="pagination.total" class="bottom">
      <label>{{ t('torrents.list.perPage') }}
        <select v-model.number="limit" class="input !py-1">
          <option v-for="n in sizes" :key="n" :value="n">{{ n }}</option>
        </select>
      </label>
      <ListPagination v-model:page="page" :pages="pagination.pages" anchor="catalogue" />
    </div>

  </div>
</template>

<script setup lang="ts">
import { flattenCategories } from '~~/shared/utils/categoryTree';
import { refDebounced } from '@vueuse/core';
import { advancedKeys, presetKeys, sortOptions } from '~~/shared/utils/catalogFilters';
import { categoryIcon } from '~/utils/catalog';
import type { TorrentRow } from '~/components/TorrentTable.vue';

interface Category {
  id: string;
  name: string;
  parentId: string | null;
  subcategories?: Category[];
}
interface Pagination {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const { user } = useUserSession();
useHead({ title: () => t('torrents.list.title') });

const isStaff = computed(() => Boolean(user.value?.isAdmin || user.value?.isModerator));

// Read all filters from the route, including after back/forward and palette searches.
const { page, clampPage } = useListPage();
function param(key: string) {
  const value = route.query[key];
  return typeof value === 'string' ? value : '';
}
function setFilters(changes: Record<string, string | undefined>) {
  return router.replace({ query: { ...route.query, ...changes, page: undefined } });
}
const search = ref(param('search'));
const searchDebounced = refDebounced(search, 300);
watch(() => param('search'), value => { search.value = value; });
watch(searchDebounced, value => {
  if (value !== param('search')) setFilters({ search: value || undefined });
});
const categoryId = computed(() => param('categoryId'));
const pendingOnly = computed(() => isStaff.value && param('pending') === '1');
const sortLabels: Record<string, string> = {
  'uploaded:desc': 'sortNewest', 'uploaded:asc': 'sortOldest',
  'size:desc': 'sortLargest', 'size:asc': 'sortSmallest',
};
function sortLabel(value: string) {
  if (sortLabels[value]) return t('torrents.list.' + sortLabels[value]);
  const [field, order] = value.split(':');
  const label = field === 'uploader' ? 'torrents.list.uploader' : 'common.' + field;
  return t(label) + ' · ' + t('torrents.list.' + order);
}
const sort = computed({
  get: () => sortOptions.includes(param('sort')) ? param('sort') : 'uploaded:desc',
  set: (value: string) => { setFilters({ sort: value === 'uploaded:desc' ? undefined : value }); },
});
const sizes = [12, 24, 48];
const limit = computed({
  get: () => sizes.includes(Number(param('limit'))) ? Number(param('limit')) : 12,
  set: (size: number) => {
    setFilters({ limit: size === 12 ? undefined : String(size) });
    document.getElementById('catalogue')?.scrollIntoView();
  },
});
const advanced = computed(() => Object.fromEntries(advancedKeys.filter(k => param(k)).map(k => [k, param(k)])));
const current = computed(() => ({
  ...advanced.value, sort: sort.value, search: search.value, categoryId: categoryId.value,
  pending: pendingOnly.value ? '1' : '',
}));
const activeCount = computed(() => Object.keys(advanced.value).length);
const panel = ref(activeCount.value > 0);
const filtered = computed(() => !!(search.value || categoryId.value || pendingOnly.value || activeCount.value));
function applyPreset(query: Record<string, string>) {
  search.value = query.search || '';
  setFilters(Object.fromEntries(presetKeys.map(k => [k, query[k] || undefined])));
}
function clearFilters() {
  applyPreset({});
}

const { data: sharedCategories } = await useSharedFetch<Category[]>('/api/categories');
const categories = computed(() => sharedCategories.value ?? []);

const { data, refresh, pending, error } = await useFetch<{ data: TorrentRow[]; canMerge: boolean; pagination: Pagination }>(
  '/api/torrents',
  {
    $fetch: usePageFetch(),
    query: computed(() => {
      const [sortBy, order] = sort.value.split(':');
      return {
        ...advanced.value,
        page: page.value,
        limit: limit.value,
        search: param('search') || undefined,
        categoryId: categoryId.value || undefined,
        sortBy,
        order,
        pending: pendingOnly.value && isStaff.value ? '1' : undefined,
      };
    }),
  }
);

const torrents = computed(() => data.value?.data ?? []);
// Staff, and the roles an admin allowed to merge
const canMerge = computed(() => isStaff.value || !!data.value?.canMerge);
const pagination = computed(() => data.value?.pagination ?? { page: 1, limit: limit.value, total: 0, pages: 0 });

clampPage(() => data.value?.pagination.pages);
const topCategories = computed(() => categories.value ?? []);
const flatCategories = computed(() => flattenCategories(topCategories.value));
const activeTop = computed(() => {
  const match = flatCategories.value.find(c => c.id === categoryId.value);
  return match?.ancestors[0] ?? match?.id ?? '';
});
const subcategories = computed(() => flattenCategories(
  topCategories.value.find(c => c.id === activeTop.value)?.subcategories ?? []
));

// Bulk actions (staff): selection is kept per page, cleared once applied
const notifications = useNotificationStore();
const selected = ref<string[]>([]);
const transferRows = ref<TorrentRow[]>([]);
const bulkCategory = ref('');
const selectedRows = computed(() => torrents.value.filter(row => selected.value.includes(row.infoHash)));
const mergeable = computed(() => selectedRows.value.length > 1 && selectedRows.value.every(row => row.isApproved !== false));
const mergeMain = ref('');
watch(selectedRows, rows => {
  if (!rows.some(row => row.infoHash === mergeMain.value)) mergeMain.value = rows[0]?.infoHash ?? '';
});
const bulkBusy = ref(false);
watch([() => param('search'), categoryId, sort, page, pendingOnly, limit, advanced], () => (selected.value = []));

function onTransferred() {
  selected.value = [];
  bulkCategory.value = '';
  return refresh();
}

function onDeleted(hash: string) {
  selected.value = selected.value.filter(h => h !== hash);
  return refresh();
}

type BulkAction = { action: 'approve' } | { action: 'delete' } | { action: 'category'; categoryId: string }
  | { action: 'merge'; main: string } | { action: 'unmerge' };

async function runBulk(payload: BulkAction) {
  if (!selected.value.length || bulkBusy.value) return;
  bulkBusy.value = true;
  const url = payload.action.endsWith('merge') ? '/api/torrents/merge' : '/api/mod/torrents/bulk';
  try {
    const res = await $fetch<{ count: number; failed?: number }>(url, {
      method: 'POST',
      body: { ...payload, infoHashes: selected.value },
    });
    notifications.success(t(`torrents.list.bulkDone.${payload.action}`, { count: res.count }));
    if (res.failed) notifications.warning(t('torrents.list.bulkPartial', { count: res.failed }));
    selected.value = [];
    bulkCategory.value = '';
    await refresh();
  } catch (err) {
    notifications.error(t('torrents.list.bulkFailed'), (err as { data?: { message?: string } }).data?.message);
  } finally {
    bulkBusy.value = false;
  }
}

async function bulkDelete() {
  if (!await requestConfirmation(t('torrents.list.confirmBulkDelete', { count: selected.value.length }))) return;
  return runBulk({ action: 'delete' });
}
</script>

<style scoped>
#catalogue { --tone:var(--site-tone,rgb(var(--ink))); container:catalogue / inline-size; scroll-margin-top:78px }
.catalog-heading,.tools,.categories,.categories button,.queue,.total,.bottom,.bottom label { display:flex; align-items:center }
.catalog-heading { gap:14px; margin-bottom:18px }
h1 { font:600 clamp(28px,3vw,40px)/1.2 var(--display,var(--font-heading)); letter-spacing:-.045em }
.total,.queue.active,.queue[aria-expanded=true],.queue[aria-pressed=true] { color:var(--tone); background:color-mix(in srgb,var(--tone) 14%,transparent) }
.total { font:500 14px/1.5 var(--font-mono); border-radius:20px; padding:2px 10px }
.catalog-heading .btn { padding:10px 19px }
.categories { overflow-x:auto; gap:clamp(16px,2.1vw,36px); border-bottom:1px solid rgb(var(--line)); scrollbar-width:thin }
.categories button { font-size:14px; font-weight:500; color:rgb(var(--ink-2)); gap:8px; flex:none; padding:12px 0 15px; position:relative }
.categories button::after { content:''; position:absolute; inset:auto 0 0; border-top:2px solid currentColor; transform:scaleX(0); transition:transform .2s }
.categories button[aria-pressed=true]::after { transform:none }
.categories button:is(:hover,[aria-pressed=true]) { color:var(--tone) }
.categories .iconify,.tools .iconify { font-size:18px }
.tools { margin:22px 0 24px; gap:12px; flex-wrap:wrap }
.search,.order { position:relative }
.search { flex:1 1 190px; max-width:32rem; margin-inline-end:auto }
.search .iconify,.order .iconify { position:absolute; inset-inline-start:13px; top:50%; transform:translateY(-50%); pointer-events:none; color:rgb(var(--ink-2)) }
.tools .input,.queue { border:1px solid rgb(var(--line)); border-radius:min(11px,var(--room-radius,7px)); height:40px; background-color:rgb(var(--surface)/.78); font-size:14px }
.tools .input:focus { border-color:var(--tone) }
.tools .order select { width:100%; max-width:215px; text-overflow:ellipsis; padding-inline-end:30px }
.queue { padding:0 12px; gap:7px; color:rgb(var(--ink-2)) }
.queue:hover { color:rgb(var(--ink)) }
.queue[aria-pressed=true] { border-color:var(--tone) }
.categories button:focus-visible { outline-offset:-2px }
.bulk { position:sticky; top:calc(var(--bar-bottom,56px) + 4px); z-index:5; border:1px solid rgb(var(--line)); border-radius:10px; padding:10px; margin-bottom:16px; background:rgb(var(--surface)/.94); backdrop-filter:blur(16px) }
.bottom { justify-content:space-between; margin-top:26px; padding-top:10px; gap:12px; border-top:1px solid rgb(var(--line)) }
.bottom label { gap:10px; color:rgb(var(--ink-2)); font-size:13px }
.bottom .pager { flex:1 }
@container catalogue (max-width:860px) {
  .tools { gap:8px; margin:16px 0 }
  .queue > span:not(.iconify) { display:none }
  .queue { padding:0 10px; min-width:40px }
  .catalog-heading { margin-bottom:10px }
}
@container catalogue (max-width:660px) {
  .search { flex-basis:100%; max-width:none }
  .tools .pager { margin-inline-start:auto }
  .order { max-width:calc(100% - 48px) }
  .order .input { min-width:0 }
  .catalog-heading { gap:8px }
  .catalog-heading .btn { padding:8px 12px }
  .bottom { flex-direction:column; gap:0 }
  .bottom .pager { order:-1 }
}
@container catalogue (max-width:440px) {

  .order { flex:1; min-width:0 }
  .order .iconify { display:none }
  .tools .order select { padding-inline:10px 18px !important; font-size:13px }
  .categories button { font-size:13px }
}
@container catalogue (max-width:330px) { .tools .pager { display:none } }
</style>
