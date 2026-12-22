<template>
  <div class="rarity">
    <header>
      <h2>{{ t(report?.enabled ? report.fresh ? 'rarity.live' : 'rarity.waiting' : 'rarity.paused') }}</h2>
      <p>{{ t('rarity.scope') }}</p>
      <div class="actions">
        <button v-if="report" class="btn switch" :disabled="busy" @click="toggle()">
          <Icon :name="report.enabled ? 'ph:pause' : 'ph:play'" />
          {{ t(report.enabled ? 'rarity.pause' : 'rarity.start') }}
        </button>
        <button class="btn refresh" :disabled="busy" @click="load()">
          <Icon name="ph:arrow-clockwise" />{{ t('common.refresh') }}
        </button>
      </div>
    </header>
    <p v-if="error" role="alert">{{ t('monitor.refused') }}</p>
    <template v-if="report">
      <template v-if="report.volumes !== undefined">
        <p v-if="!report.volumes" role="status" class="card p-4">{{ t('rarity.stale') }}</p>
        <template v-else>
          <FeatureHint v-slot="{ dismiss }" feature="preservation">
            <button class="underline font-semibold" @click="expanded = true; dismiss()">{{ t('rarity.volumes') }}</button>
          </FeatureHint>
          <section class="card p-4 text-sm">
            <button class="actions font-semibold" :aria-expanded="expanded" @click="expanded = !expanded">
              <Icon name="ph:hard-drives" class="text-xl" />{{ t('rarity.volumes') }} ({{ report.volumes.length }})
              <Icon :name="expanded ? 'ph:caret-up' : 'ph:caret-down'" />
            </button>
            <template v-if="expanded">
              <p class="note mt-2">{{ t('rarity.local') }}</p>
              <div v-for="volume in report.volumes" :key="volume.id" class="volume">
                <strong><bdi>{{ volume.id }}</bdi></strong>
                <span>{{ t('rarity.' + volume.status) }}</span>
                <div>
                  <progress :max="volume.quota" :value="volume.used" :aria-label="volume.id" />
                  <bdi>{{ formatSize(volume.used) }} / {{ formatSize(volume.quota) }}</bdi>
                </div>
                <bdi>{{ formatSize(volume.rate) }}/s</bdi>
              </div>
            </template>
          </section>
        </template>
      </template>
      <FeatureHint v-if="report.enabled" v-slot="{ dismiss }" feature="rarity">
        <button class="underline font-semibold" :disabled="busy" @click="alerts = true; dismiss(); reset()">{{ t('rarity.alerts') }}</button>
      </FeatureHint>
      <p class="note">{{ t('rarity.explain') }}</p>
      <form class="tools" @submit.prevent="reset">
        <label class="search">
          <input v-model.trim="search" class="input" type="search" :aria-label="t('common.search')" maxlength="120"
            :placeholder="t('common.search')" />
          <button :disabled="busy" :aria-label="t('common.search')"><Icon name="ph:magnifying-glass" /></button>
        </label>
        <select v-model="sort" :disabled="busy" class="input" :aria-label="t('torrents.list.sort')" @change="reset">
          <option v-for="key in watchSorts" :key="key" :value="key">{{ t(key === 'size' ? 'common.size' : 'rarity.' + key) }}</option>
        </select>
        <label class="actions"><input v-model="alerts" type="checkbox" :disabled="busy" @change="reset" />{{ t('rarity.alerts') }}</label>
      </form>
      <section class="card sheet" :aria-busy="busy">
        <div class="legend">
          <strong>{{ t('common.seeders') }} · {{ t('rarity.history') }}</strong>
          <span v-for="key in marks" :key="key"><i :data-count="key"></i>{{ markValue(key) }}</span>
        </div>
        <p v-if="!report.rows.length" class="p-5">{{ t('monitor.empty') }}</p>
        <article v-for="row in report.rows" :key="row.hash" :data-alert="row.alert">
          <div class="identity">
            <NuxtLink :to="'/torrents/' + row.hash">{{ row.name }}</NuxtLink>
            <small>{{ formatSize(row.size) }} · {{ t('rarity.copies') }} {{ row.copies }}</small>
            <small v-if="row.verifiedAt">{{ t('rarity.checked') }} {{ date(row.verifiedAt) }}</small>
          </div>
          <div>
            <strong class="status">
              <Icon v-if="row.alert" name="ph:warning-diamond-fill" />{{ t('rarity.' + row.signal) }}
            </strong>
            <div class="series" dir="ltr" role="img" :aria-label="summary(row)">
              <i v-for="(mark,i) in row.history" :key="i" :data-count="mark" :title="hourLabel(row, i, mark)" />
            </div>
            <small>{{ t('rarity.measured') }} {{ date(row.measured) }}</small>
          </div>
          <dl>
            <div><dt>{{ t('rarity.lastSeen') }}</dt><dd>{{ date(row.lastSeen) }}</dd></div>
            <div><dt>{{ t('rarity.completed') }}</dt><dd>{{ date(row.lastCompletion) }}</dd></div>
          </dl>
          <button v-if="row.alert" class="btn btn-secondary" :disabled="busy" :aria-pressed="row.calling"
            @click="load({action:'call',hash:row.hash,enable:!row.calling})">
            <Icon :name="row.calling ? 'ph:x' : 'ph:lifebuoy'" />
            {{ t(row.calling ? 'rarity.cancel' : 'rarity.call') }}
          </button>
        </article>
      </section>
      <nav v-if="page>1 || report.more" class="actions">
        <button class="btn btn-secondary" :disabled="page===1 || busy" @click="page--; load()">{{ t('common.previous') }}</button>
        <span>{{ page }}</span>
        <button class="btn btn-secondary" :disabled="!report.more || busy" @click="page++; load()">{{ t('common.next') }}</button>
      </nav>
    </template>
    <p v-else-if="busy" role="status">{{ t('common.loading') }}</p>
  </div>
</template>

<script setup lang="ts">
import { formatSize } from '~/utils/format';
import { HOUR, watchSorts, type WatchSort, type WatchPage, type WatchRow } from '~~/shared/utils/sourceWatch';

const { t, locale } = useI18n();
const report = ref<WatchPage|null>(null);
const expanded = ref(false);
const sort = ref<WatchSort>('urgency');
const search = ref(''), query = ref(''), page = ref(1);
const alerts = ref(false), busy = ref(false), error = ref(false);
const marks = ['.', '0', '1', '2'];
const markValue = (mark:string) => mark === '.' ? t('common.unknown') : mark === '2' ? '2+' : mark;
const formatter = computed(() => new Intl.DateTimeFormat(locale.value,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}));
const date = (value:number|null) => value ? formatter.value.format(value) : '—';
const hourLabel = (row:WatchRow, i:number, mark:string) =>
  (row.measured ? date((Math.floor(row.measured/HOUR) - 23 + i)*HOUR) + ' · ' : '') + t('common.seeders') + ' ' + markValue(mark);
const summary = (row:WatchRow) => [...row.history].map((mark,i) => hourLabel(row,i,mark)).join(', ');
function reset() {
  page.value = 1;
  query.value = search.value;
  void load();
}
function toggle() {
  alerts.value = false;
  page.value = 1;
  void load({action:'toggle',enable:!report.value?.enabled});
}
async function load(command?: {action:'toggle'|'call';enable:boolean;hash?:string}) {
  if (busy.value) return;
  busy.value = true;
  error.value = false;
  const url = '/api/admin/rarity';
  try {
    if (command) await $fetch(url,{method:'POST',body:command});
    report.value = await $fetch<WatchPage>(url,{method:'POST',body:{
      action:'list',sort:sort.value,search:query.value,page:page.value,alerts:alerts.value,
    }});
  } catch {
    report.value = null;
    error.value = true;
  } finally { busy.value = false; }
}
let timer: ReturnType<typeof setInterval>;
onMounted(() => {
  void load();
  timer = setInterval(() => { if (!document.hidden && (report.value?.enabled || report.value?.volumes !== undefined)) void load(); }, 60_000);
});
onUnmounted(() => clearInterval(timer));
</script>

<style scoped>
.rarity { display:grid; gap:16px; container-type:inline-size; overflow-wrap:anywhere; }
.rarity > * { min-width:0 }
header { position:relative; isolation:isolate; overflow:hidden; padding:24px; color:#f5f7fb; border-radius:14px; background:#051224 }
header::before { content:''; position:absolute; inset:0; z-index:-1; background:linear-gradient(90deg,#051224fa,#051224d9 48%,transparent 86%),url('/images/federation/independent.webp') 75% 50% / cover }
header:dir(rtl)::before { transform:scaleX(-1) }
h2 { font:600 clamp(21px,3cqw,30px)/1.15 var(--display); letter-spacing:-.03em }
header p { max-width:min(65%,64ch); line-height:1.55; margin:9px 0 16px; font-size:14px }
.actions,.tools,.legend,.legend span,.status,.search { display:flex; flex-wrap:wrap; align-items:center; gap:9px }
header .switch { background:#f5f7fb; color:#051224 }
header .refresh { border:1px solid #ffffff70; color:white; background:#05122499 }
.tools { gap:16px }
.volume { display:grid; grid-template-columns:1fr 1fr 2fr 1fr; gap:12px; align-items:center; margin-top:12px; padding-top:12px; border-top:1px solid rgb(var(--line)) }
.volume progress { display:block; appearance:none; width:100%; height:7px; border:0; border-radius:5px; overflow:hidden; background:rgb(var(--line)); margin-bottom:6px; accent-color:rgb(var(--free)) }
.volume progress::-webkit-progress-bar { background:rgb(var(--line)) }
.volume progress::-webkit-progress-value { background:rgb(var(--free)); border-radius:5px }
.volume progress::-moz-progress-bar { background:rgb(var(--free)) }
.search { position:relative; flex:1 1 190px }
.search input { padding-inline-end:46px; width:100% }
.search button { position:absolute; inset-inline-end:0; width:42px; height:100%; display:grid; place-items:center }
select.input { width:auto; max-width:100% }
.legend { padding:13px 18px; gap:10px 20px; font-size:13px; color:rgb(var(--ink-2)) }
.legend strong { color:rgb(var(--ink)); margin-inline-end:auto }
.legend i,.series i { background:rgb(var(--line)); border-radius:2px; height:10px; width:10px }
i[data-count='0'] { background:#ef766b }
i[data-count='1'] { background:#e7ae54 }
i[data-count='2'] { background:#38ba98 }
article { display:grid; grid-template-columns:minmax(0,1.3fr) minmax(175px,1fr) minmax(0,1fr) minmax(125px,.8fr); gap:18px; align-items:center; padding:20px 18px; border-top:1px solid rgb(var(--line)); font-size:14px }
article .btn { white-space:normal; justify-self:start; height:auto }
article[data-alert=true] .status { color:rgb(var(--danger)) }
.identity a { font:600 16px/1.35 var(--display) }
.identity a:hover { text-decoration:underline }
small,dt,.note { display:block; font-size:12px; line-height:1.5; color:rgb(var(--ink-2)) }
small { margin-top:5px }
.series { display:grid; grid-template-columns:repeat(24,1fr); align-items:end; gap:2px; height:22px; margin-top:6px }
.series i { width:100%; height:5px }
.series i[data-count='0'] { height:8px }
.series i[data-count='1'] { height:14px }
.series i[data-count='2'] { height:22px }
dl { font-variant-numeric:tabular-nums; font-size:13px }
dl div+div { margin-top:6px }
@container (max-width:860px) {
  article { grid-template-columns:1fr 1fr; gap:14px }
  header p { max-width:80% }
}
@container (max-width:530px) {
  .volume { grid-template-columns:1fr 1fr; gap:6px }
  .volume div { grid-column:1 / -1 }
  article { grid-template-columns:100%; padding:16px }
  dl { display:grid; grid-template-columns:1fr 1fr; gap:6px }
  dl div+div { margin-top:0 }
  header { padding:18px }
  header p { max-width:none }
  header::before { opacity:.45 }
  .tools { gap:10px }
  .legend strong { flex-basis:100% }
}
</style>
