<template>
  <table class="releases">
    <thead>
      <tr>
        <th v-if="selectable" class="pick">
          <input type="checkbox" :checked="allSelected" :indeterminate="someSelected && !allSelected"
            :aria-label="t('torrents.table.selectAll')" @change="emit('update:selected', toggleAll(selected ?? [], visibleHashes))" />
        </th>
        <th v-for="col in columns" :key="col.id" :class="col.css" scope="col"
          :aria-sort="field === col.id ? direction === 'asc' ? 'ascending' : 'descending' : 'none'">
          <button type="button" :title="t(col.label)" :aria-label="t(col.label)" @click="toggleSort(col.id)">
            <Icon v-if="col.icon" :name="col.icon" :class="col.color" aria-hidden="true" />
            <span class="stat-label">{{ t(col.label) }}</span>
            <Icon class="caret" :name="field === col.id ? direction === 'asc' ? 'ph:caret-up-bold' : 'ph:caret-down-bold' : 'ph:caret-up-down'" aria-hidden="true" />
          </button>
        </th>
        <th class="actions"><span class="sr-only">{{ t('common.actions') }}</span></th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="{ torrent, image, tags } in rows" :key="torrent.id" :class="{ checked: selected?.includes(torrent.infoHash) }">
        <td v-if="selectable" class="pick">
          <input type="checkbox" :checked="selected?.includes(torrent.infoHash)"
            :aria-label="t('torrents.table.select', { name: torrent.name })"
            @change="emit('update:selected', toggleSelection(selected ?? [], torrent.infoHash))" />
        </td>
        <td class="release">
          <NuxtLink :to="'/torrents/' + torrent.infoHash" class="entry" :title="torrent.name">
            <span class="shot" aria-hidden="true">
              <Icon :name="categoryIcon(torrent.category?.name)" />
              <img v-if="image" :src="image" loading="lazy" decoding="async" alt="" @error="hideBroken" />
            </span>
            <span class="identity">
              <bdi>{{ torrent.name }}</bdi>
              <span class="metadata">
                <span v-if="torrent.isNew" class="badge new">{{ t('watchlist.new') }}</span>
                <span v-if="torrent.versionCount" class="badge text-free"><Icon name="ph:stack" />{{ torrent.versionCount }} · {{ t('torrents.detail.versions') }}</span>
                <span v-if="torrent.isApproved === false" class="badge text-leech">{{ t('torrents.table.pending') }}</span>
                <span v-if="torrent.category" class="category">
                  <Icon :name="categoryIcon(torrent.category.name)" aria-hidden="true" />
                  {{ categoryPath(torrent.category) }}
                </span>
                <span v-for="tag in tags" :key="tag" class="badge">{{ tag }}</span>
              </span>
            </span>
          </NuxtLink>
        </td>
        <td class="author">
          <NuxtLink v-if="torrent.uploader" :to="'/users/' + torrent.uploader.id" :title="torrent.uploader.username">
            <UserAvatar :name="torrent.uploader.username" size="sm" />
            <bdi class="truncate">{{ torrent.uploader.username }}</bdi>
          </NuxtLink>
          <span v-else>—</span>
        </td>
        <td class="size">{{ formatSize(torrent.size) }}</td>
        <td v-for="stat in counters" :key="stat.id" class="stat" :title="t(stat.label)">
          <span :class="stat.color"><Icon :name="stat.icon" aria-hidden="true" />{{ torrent.stats[stat.id].toLocaleString(locale) }}</span>
        </td>
        <td class="age"><time :datetime="torrent.createdAt" data-allow-mismatch="text"
          :title="formatDate(torrent.createdAt)">{{ formatAge(torrent.createdAt) }}</time></td>
        <td class="actions">
          <div>
            <WatchToggle class="save" type="torrent" :target="torrent.infoHash" :name="torrent.name"
              @changed="on => { if (!on) emit('unwatched', torrent.infoHash); }" />
            <TorrentDownload v-if="torrent.isApproved !== false" compact class="grab" :hash="torrent.infoHash" :name="torrent.name"
              :can-download="torrent.canDownload !== false">
              <Icon name="ph:download-simple-bold" />
            </TorrentDownload>
            <button v-else-if="canDelete" type="button" class="approve" :title="t('common.approve')"
              :aria-label="t('common.approve')" @click="approveTorrent(torrent)"><Icon name="ph:check-bold" /></button>
            <button v-if="canDelete" type="button" class="remove" :title="t('torrents.table.deleteTorrent')"
              :aria-label="t('torrents.table.deleteTorrent')" @click="deleteTorrent(torrent)"><Icon name="ph:trash" /></button>
          </div>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<script setup lang="ts">
import { categoryIcon, thumbnail, releaseTags } from '~/utils/catalog';
import { toggleAll, toggleSelection } from '~~/shared/utils/bulk';

interface CategoryRef {
  id: string;
  name: string;
  parentId?: string | null;
}

export interface TorrentRow {
  uploader?: { id: string; username: string } | null;
  poster?: string | null;
  banner?: string | null;
  id: string;
  infoHash: string;
  name: string;
  size: number;
  createdAt: string;
  versionCount?: number;
  mergeGroup?: string | null;
  isApproved?: boolean;
  canDownload?: boolean;
  /** Watchlist: not seen there yet */
  isNew?: boolean;
  category?: CategoryRef | null;
  tags?: { id: string; name: string }[];
  stats: { seeders: number; leechers: number; completed: number };
}

const props = defineProps<{
  torrents: TorrentRow[];
  categories?: { id: string; name: string; path?: string }[];
  canDelete?: boolean;
  /** Checkbox column for bulk actions (v-model:selected, info hashes) */
  selectable?: boolean;
  selected?: string[];
}>();

const emit = defineEmits<{
  deleted: [infoHash: string];
  approved: [infoHash: string];
  unwatched: [infoHash: string];
  'update:selected': [selected: string[]];
}>();

const visibleHashes = computed(() => props.torrents.map((t) => t.infoHash));
const someSelected = computed(() => visibleHashes.value.some((h) => props.selected?.includes(h)));
const allSelected = computed(
  () => visibleHashes.value.length > 0 && visibleHashes.value.every((h) => props.selected?.includes(h))
);

async function approveTorrent(torrent: TorrentRow) {
  try {
    await $fetch(`/api/mod/torrents/${torrent.infoHash}/approve`, { method: 'POST' });
    emit('approved', torrent.infoHash);
  } catch {
    notifyFailure(t('torrents.table.approveFailed'));
  }
}
const { t, locale } = useI18n();
const counters = [
  { id: 'seeders', label: 'common.seeders', color: 'text-seed', icon: 'ph:arrow-up-bold' },
  { id: 'leechers', label: 'common.leechers', color: 'text-leech', icon: 'ph:arrow-down-bold' },
  { id: 'completed', label: 'common.completed', color: 'text-text-secondary', icon: 'ph:check-circle' },
] as const;
const columns = [
  { id: 'name', label: 'common.name', css: 'release' },
  { id: 'uploader', label: 'torrents.list.uploader', css: 'author' },
  { id: 'size', label: 'common.size', css: 'size' },
  ...counters.map(c => ({ ...c, css: 'stat' })),
  { id: 'uploaded', label: 'torrents.table.age', css: 'age' },
];
const sort = defineModel<string>('sort', { required: true });
const field = computed(() => sort.value.split(':')[0]);
const direction = computed(() => sort.value.split(':')[1]);
function toggleSort(id: string) {
  const ascending = field.value === id ? direction.value === 'desc' : ['name', 'uploader'].includes(id);
  sort.value = id + (ascending ? ':asc' : ':desc');
}
const rows = computed(() => props.torrents.map(torrent => ({
  torrent,
  image: thumbnail(torrent),
  tags: [...new Set([...releaseTags(torrent.name), ...(torrent.tags ?? []).map(tag => tag.name)])],
})));
function hideBroken(event: Event) { (event.target as HTMLImageElement).hidden = true; }

/** "Movies / UHD" when the category has a parent */
function categoryPath(category: CategoryRef): string {
  return props.categories?.find(c => c.id === category.id)?.path ?? category.name;
}

async function deleteTorrent(torrent: TorrentRow) {
  if (!await requestConfirmation(t('torrents.table.confirmDelete', { name: torrent.name }))) return;
  try {
    await $fetch(`/api/torrents/${torrent.infoHash}`, { method: 'DELETE' });
    emit('deleted', torrent.infoHash);
  } catch {
    notifyFailure(t('torrents.table.deleteFailed'));
  }
}
</script>

<style scoped>
.releases {
  width:100%; border-collapse:separate; border-spacing:0;
  color:rgb(var(--ink-2)); font-size:13px; font-variant-numeric:tabular-nums;
}
th,td { text-align:center; padding:12px clamp(8px,1.1vw,20px); white-space:nowrap; vertical-align:middle }
th { background:rgb(var(--ink)/.025); font-size:12px; font-weight:500; height:44px }
th button { display:inline-flex; align-items:center; min-height:32px; vertical-align:middle }
th button:hover,th[aria-sort]:not([aria-sort=none]) { color:var(--tone) }
th button .caret { margin-inline:4px 0; font-size:12px; opacity:.5 }
th:not([aria-sort=none]) .caret,th button:hover .caret { opacity:1 }
td { border-top:1px solid rgb(var(--line)/.65) }
tbody tr { transition:background .18s }
tbody tr:hover { background:rgb(var(--ink)/.035) }
tbody tr.checked { background:color-mix(in srgb,var(--tone) 9%,transparent) }
.pick { width:42px; padding-inline:18px 2px }
input { vertical-align:middle; width:15px; height:15px; accent-color:var(--tone); cursor:pointer }
.release { text-align:start; width:100%; white-space:normal; overflow-wrap:anywhere }
.entry { display:flex; align-items:center; gap:16px }
.shot {
  display:grid; place-items:center; position:relative; flex:none; width:100px; height:56px;
  overflow:hidden; background:rgb(var(--ink)/.06); border-radius:min(var(--room-radius,7px),8px); font-size:22px; color:var(--tone)
}
.shot img { width:100%; height:100%; position:absolute; inset:0; object-fit:cover; object-position:73% 42%; transition:transform .35s ease }
.shot::after { content:''; position:absolute; inset:0; border-radius:inherit; border:1px solid #ffffff1a }
@media(prefers-reduced-motion:no-preference) { .entry:hover img { transform:scale(1.07) } }
.identity { min-width:0 }
.identity bdi { color:rgb(var(--ink)); font-size:15px; line-height:1.35; font-weight:500; letter-spacing:-.012em }
.entry:hover bdi,.author a:hover { color:var(--tone) }
.metadata,.category,.author a,.actions div,.actions a,.actions button { display:flex; align-items:center }
.metadata { margin-top:6px; gap:5px; flex-wrap:wrap; font-size:12px }
.category { gap:5px; margin-inline-end:6px; color:var(--tone) }
.category .iconify { font-size:15px; flex:none }
.badge { padding:1px 6px; font-size:11px; line-height:1.4; font-weight:500; background:rgb(var(--ink)/.045); border:1px solid rgb(var(--ink)/.10); border-radius:5px }
.author { text-align:start }
.author a { gap:8px; max-width:clamp(110px,10vw,155px) }
.size { text-align:end }
td.size { color:rgb(var(--ink)); font-weight:500 }
.stat .iconify { font-size:15px; vertical-align:-3px; margin-inline-end:4px }
td.stat { font-size:14px; font-weight:500 }
td.stat .iconify { display:none }
.age { text-align:end }
.actions div { gap:6px; justify-content:flex-end }
.actions a,.actions button { border-radius:10px; height:36px; width:36px; justify-content:center; font-size:17px; transition:background .2s,color .2s }
.grab,.approve { background:color-mix(in srgb,var(--tone) 9%,transparent); border:1px solid color-mix(in srgb,var(--tone) 14%,transparent); color:var(--tone) }
.grab:not(:disabled,[aria-disabled=true]):hover,.approve:hover { background:color-mix(in srgb,var(--tone) 20%,transparent) }
.approve { color:rgb(var(--seed)) }
.actions .save { width:30px }
.actions .save:hover { color:var(--tone) }
.badge.new { color:var(--tone); border-color:currentColor }
.actions .remove { width:29px; color:rgb(var(--ink-3)) }
.actions .remove:hover { color:rgb(var(--danger)); background:rgb(var(--danger)/.1) }
@container catalogue (max-width:1220px) {
  th,td { padding-inline:10px }
  .shot { width:84px; height:52px }
  .entry { gap:12px }
  th.stat .stat-label { position:absolute; clip-path:inset(50%); width:1px; overflow:hidden }
  th.stat .iconify { margin:0 }
  .stat { min-width:54px }
}
@container catalogue (max-width:965px) {
  .author { display:none }
  th,td { padding-inline:7px }
  .pick { padding-inline:12px 4px }
  .shot { width:68px; height:52px }
  .stat { min-width:42px }
}
@container catalogue (max-width:740px) {
  .releases, tbody, thead { display:block }
  tr { display:grid; grid-template-columns:auto auto auto auto auto 1fr auto; align-items:center; padding:12px; gap:8px 10px }
  thead tr { padding-block:8px; background:rgb(var(--ink)/.025) }
  th,td { border:0; width:auto; padding:0; height:auto; background:none }
  tbody tr { border-top:1px solid rgb(var(--line)/.7) }
  .pick { grid-column:1; grid-row:1; width:auto; padding:0 }
  .release { grid-column:2/7; grid-row:1; width:auto; min-width:0 }
  .release:first-child { grid-column:1/7 }
  .shot { width:76px; height:54px }
  .actions { grid-column:7; grid-row:1 }
  .actions div { gap:2px }
  .identity bdi { font-size:14px }
  .metadata { gap:4px; margin-top:4px }
  .metadata .badge { font-size:10px; padding:1px 4px }
  .category { font-size:11px }
  .size { grid-column:1/3; text-align:start }
  th:not(.pick,.release) { display:none }
  td.stat,.age,.size { min-width:0; font-size:12px; grid-row:2 }
  td.stat .iconify { display:inline-block; margin-inline-end:2px; font-size:13px; vertical-align:-2px }
  .age { grid-column:6/8; overflow:hidden; text-overflow:ellipsis }
}
@container catalogue (max-width:480px) {
  tr { gap:9px 7px; padding:12px 10px }
  .entry { gap:9px }
  .shot { width:52px; height:56px }
  /* Side by side, so the row keeps the height of its picture */
  .actions div { flex-wrap:wrap; width:68px }
  .actions .remove { height:26px }
  @media(pointer:coarse) {
    .actions div { width:76px }
    .actions .remove { width:36px; height:36px }
  }
  .identity bdi { font-size:13px }
  .category { margin-inline-end:2px }
  .category .iconify { display:none }
}
@container catalogue (max-width:340px) {
  .shot { display:none }
  .age { display:none }
}
</style>
