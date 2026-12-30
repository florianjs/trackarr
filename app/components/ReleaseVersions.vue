<template>
  <section id="versions" class="card versions">
    <div class="card-header flex flex-wrap gap-3">
      <h2 class="flex items-center gap-2"><Icon name="ph:stack-duotone" class="text-free" />
        {{ t('torrents.detail.versions') }} <small class="num">{{ visible.length }} / {{ rows.length }}</small>
      </h2>
      <div role="group" :aria-label="t('torrents.list.sort')" class="sorts">
        <button v-for="field in sortFields" :key="field.key" type="button" :aria-pressed="sort===field.key"
          @click="orderBy(field.key)">
          <Icon :name="field.icon" aria-hidden="true" />
          {{ t(field.label) }}
          <template v-if="sort===field.key">
            <Icon :name="ascending?'ph:arrow-up-bold':'ph:arrow-down-bold'" aria-hidden="true" />
            <span class="sr-only">{{ t(ascending?'torrents.list.asc':'torrents.list.desc') }}</span>
          </template>
        </button>
      </div>
    </div>
    <button v-if="groups.length" type="button" class="facets-toggle" :aria-expanded="showFacets" aria-controls="version-facets" @click="showFacets=!showFacets">
      <Icon name="ph:sliders-horizontal" aria-hidden="true" />{{ t('torrents.list.filters') }}
      <span v-if="active.length" class="text-free truncate">{{ active.join(' · ') }}</span>
      <Icon :name="showFacets?'ph:caret-up':'ph:caret-down'" class="ms-auto" aria-hidden="true" />
    </button>
    <div v-if="groups.length" id="version-facets" class="facets" :class="{open:showFacets}">
      <div v-for="group in groups" :key="group.id" class="facet">
        <small>{{ group.label }}</small>
        <button v-for="value in group.values" :key="value" class="chip" :aria-pressed="selected[group.id]===value"
          @click="selected[group.id]=selected[group.id]===value?'':value">{{ value }}</button>
      </div>
      <button v-if="filtered" class="text-sm text-free" @click="reset">{{ t('common.reset') }}</button>
    </div>
    <article v-for="row in visible" :key="row.infoHash" :class="{current:row.infoHash===current.infoHash}">
      <div class="min-w-0">
        <div class="flex gap-1 flex-wrap items-center mb-1">
          <small v-if="row.infoHash===current.infoHash" class="text-free">{{ t('torrents.detail.currentVersion') }}</small>
          <small v-if="row.suggested" class="text-leech">{{ t('torrents.detail.suggested') }}</small>
          <span v-for="token in row.tags" :key="token">{{ token }}</span>
        </div>
        <NuxtLink :to="'/torrents/'+row.infoHash" class="break-words font-medium hover:underline">{{ row.name }}</NuxtLink>
        <p class="text-xs text-text-secondary mt-1" data-allow-mismatch="text">{{ [row.uploader,formatAge(row.createdAt)].filter(Boolean).join(' · ') }}</p>
      </div>
      <div class="metrics num">
        <b>{{ formatSize(row.size) }}</b>
        <span class="text-seed" :title="t('common.seeders')">↑ {{ row.seeders }}</span>
        <span class="text-leech" :title="t('common.leechers')">↓ {{ row.leechers }}</span>
        <TorrentDownload :hash="row.infoHash" :name="row.name" :can-download="row.canDownload !== false" class="btn btn-secondary">
          <Icon name="ph:download-simple-bold" />
        </TorrentDownload>
      </div>
    </article>
    <div v-if="!visible.length" class="card-body"><button class="btn btn-secondary" @click="reset">{{ t('common.reset') }}</button></div>
  </section>
</template>
<script setup lang="ts">
import { releaseFeatures, type Version } from '~~/shared/utils/mediaVersions';
const props = defineProps<{current:Version;versions:Version[]}>();
const { t } = useI18n();
const sortFields = [
  { key:'seeders', label:'common.seeders', icon:'ph:users' },
  { key:'quality', label:'torrents.detail.quality', icon:'ph:monitor-play' },
  { key:'size', label:'common.size', icon:'ph:hard-drive' },
  { key:'date', label:'torrents.detail.createdAt', icon:'ph:calendar-blank' },
] as const;
type SortKey = typeof sortFields[number]['key'];
const sort = ref<SortKey>('seeders');
const ascending = ref(false);
function orderBy(key:SortKey) {
  ascending.value = sort.value===key ? !ascending.value : key==='size';
  sort.value = key;
}
const selected = reactive({quality:'', languages:'', audio:'', codec:'', source:''});
const keys = Object.keys(selected) as (keyof typeof selected)[];
const active = computed(() => keys.map(key=>selected[key]).filter(Boolean));
const filtered = computed(() => active.value.length>0);
// Narrow cards only: the filters would push the versions a full screen down
const showFacets = ref(false);
function reset() { for (const key of keys) selected[key]=''; }
const rows = computed(() => [props.current,...props.versions].map(row=>{
  const {resolution, ...rest} = releaseFeatures(row.name);
  const fields = {quality:resolution?[resolution]:[], ...rest};
  return {...row, fields, height:parseInt(resolution ?? '0'), tags:[...new Set(Object.values(fields).flat())]};
}));
const groups = computed(() => {
  const labels = {quality:t('torrents.detail.quality'),languages:t('common.language'),audio:'Audio',codec:'Codec',source:'Source'};
  return keys.map(id=>({id,label:labels[id],values:[...new Set(rows.value.flatMap(row=>row.fields[id]))]}))
    .filter(group=>group.values.length && group.values.length<24 && group.values.some(v=>rows.value.some(row=>!row.fields[group.id].includes(v))));
});
const visible = computed(()=>rows.value.filter(row=>keys.every(key=>!selected[key] || row.fields[key].includes(selected[key]))).sort((a,b)=>{
  const direction = ascending.value ? 1 : -1;
  switch (sort.value) {
    case 'quality':
      if (!a.height || !b.height) return b.height-a.height;
      return direction*(a.height-b.height) || b.seeders-a.seeders;
    case 'size': return direction*(a.size-b.size);
    case 'date': return direction*(Date.parse(a.createdAt)-Date.parse(b.createdAt));
    default: return direction*(a.seeders-b.seeders) || b.height-a.height;
  }
}));
</script>
<style scoped>
.versions { container-type:inline-size; scroll-margin-top:80px }
.sorts { display:flex; flex-wrap:wrap; gap:4px; background:rgb(var(--ink)/.045); padding:4px; border-radius:14px }
.sorts button { display:flex; align-items:center; justify-content:center; gap:6px; min-height:34px; padding:6px 12px; font-size:13px; font-weight:600; border-radius:10px; color:rgb(var(--ink-2)) }
.sorts button:hover { color:rgb(var(--ink)); background:rgb(var(--ink)/.06) }
.sorts button[aria-pressed=true] { color:var(--tone); background:var(--wash); box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--tone) 38%,transparent) }
@container(max-width:610px) {
  .sorts { width:100%; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)) }
  .sorts button { min-height:40px; padding-inline:4px }
}
.facets { padding:16px 22px; display:grid; gap:9px; justify-items:start }
.facet { display:flex; flex-wrap:wrap; align-items:center; gap:8px }
.facets-toggle { display:none }
.facets small { width:80px; color:rgb(var(--ink-2)) }
.chip,article div:first-child > div span { font-size:12px; font-weight:600; padding:3px 8px; border-radius:6px; background:rgb(var(--ink)/.07) }
.chip { border:1px solid rgb(var(--line)); padding:5px 12px; border-radius:24px }
.chip:hover,.chip[aria-pressed=true] { border-color:rgb(var(--free)); color:rgb(var(--free)) }
article { border-top:1px solid rgb(var(--line)); padding:18px 22px; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:16px; align-items:center }
article.current,.chip[aria-pressed=true] { background:rgb(var(--free)/.08) }
article.current { border-inline-start:3px solid rgb(var(--free)) }
.metrics { display:grid; grid-template-columns:95px 66px 66px auto; align-items:center; gap:8px; font-size:14px }
small { font-size:13px; font-weight:500; margin-inline-end:6px }
@container(max-width:740px) { article { grid-template-columns:minmax(0,1fr); padding:14px } .metrics { grid-template-columns:auto auto auto auto; font-size:12px } .facets { padding:14px } }
@container(max-width:610px) {
  .facets-toggle { display:flex; align-items:center; gap:8px; width:100%; min-height:46px; padding:0 14px; font-size:14px; font-weight:500; color:rgb(var(--ink-2)) }
  .facets { padding-top:4px }
  .facets:not(.open) { display:none }
  .chip { min-height:36px }
}
</style>
