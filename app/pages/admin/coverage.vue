<template>
  <div class="coverage">
    <header>
      <NuxtLink to="/admin/federation" class="inline-flex items-center gap-2 text-sm">
        <Icon name="ph:arrow-left" class="rtl:-scale-x-100" />{{ t('federation.label') }}
      </NuxtLink>
      <h1>{{ t('monitor.title') }}</h1>
      <p>{{ t('monitor.scope') }}</p>
    </header>

    <div class="metrics">
      <button v-for="key in metrics" :key="key" class="card metric" :class="key" type="button"
        :disabled="busy" :aria-pressed="filter===key" @click="guide?.dismiss();choose(key)">
        <span>{{ t('monitor.'+key) }}</span>
        <strong class="num">{{ report?.[key==='all'?'total':key].toLocaleString(locale) ?? '—' }}</strong>
      </button>
    </div>

    <form class="tools" @submit.prevent="choose(filter)">
      <label>{{ t('monitor.search') }}
        <input v-model.trim="query" type="search" maxlength="120" class="input" :disabled="busy" />
      </label>
      <label>{{ t('monitor.reason') }}
        <select v-model="filter" class="input" :disabled="busy" @change="choose(filter)">
          <option value="attention">{{ t('monitor.attention') }}</option>
          <option value="all">{{ t('monitor.all') }}</option>
          <option v-for="key in reasons" :key="key" :value="key">{{ label(key) }}</option>
        </select>
      </label>
      <button class="btn btn-primary" :disabled="busy"><Icon name="ph:magnifying-glass" />{{ t('common.search') }}</button>
      <button class="btn btn-secondary" type="button" :disabled="busy" @click="load()">
        <Icon name="ph:arrow-clockwise" />{{ t('common.refresh') }}
      </button>
    </form>
    <FeatureHint v-if="report" ref="guide" feature="coverage"><strong>{{ t('monitor.attention') }}</strong></FeatureHint>

    <p v-if="error" role="alert">{{ t('succession.error') }}</p>
    <p role="status" class="text-sm">{{ busy?t('common.loading'):message }}</p>
    <section v-if="report" class="card" :aria-label="t('monitor.title')" :aria-busy="busy">
      <div v-if="eligible.length" class="bar batch">
        <label><input type="checkbox" :checked="selected.length===eligible.length" :indeterminate="selected.length>0 && selected.length<eligible.length"
          :disabled="busy" @change="selected=selected.length===eligible.length?[]:eligible.slice()" /> {{ t('monitor.select') }}</label>
        <button type="button" class="btn btn-secondary" :disabled="busy || !selected.length" @click="recheck">
          {{ t('protection.recheck') }} · {{ selected.length }}
        </button>
      </div>
      <p v-if="!report.rows.length" class="p-5">{{ t('monitor.empty') }}</p>
      <article v-for="row in report.rows" :key="row.hash+row.id" :data-state="row.state">
        <div class="info">
          <NuxtLink v-if="row.visible && row.name" :to="'/torrents/'+row.hash" class="font-semibold hover:underline">
            <bdi>{{ row.name }}</bdi>
          </NuxtLink>
          <strong v-else-if="row.name"><bdi>{{ row.name }}</bdi></strong>
          <code dir="ltr">{{ row.hash }}</code>
          <label v-if="row.id" class="text-xs">
            <input v-if="canRequestCheck(row.state)" v-model="selected" type="checkbox" :value="row.id"
              :disabled="busy" :aria-label="t('protection.recheck')+' '+row.id" />
            {{ t(row.illustrated ? 'protection.illustrated' : 'protection.'+row.scope) }} · <bdi dir="ltr" :title="row.id">{{ row.id.slice(0,8) }}</bdi>
          </label>
        </div>
        <div>
          <strong class="status"><Icon :name="row.state==='verified'?'ph:check-circle-fill':'ph:info'" />
            {{ label(row.state) }} <bdi v-if="row.id">{{ row.copies }}/2</bdi>
          </strong>
          <p v-if="row.confirmed" class="text-xs mt-1">{{ t('protection.last') }} · {{ new Date(row.confirmed).toLocaleString(locale) }}</p>
          <p v-if="refused.includes(row.id)" class="text-danger">{{ t('monitor.refused') }}</p>
        </div>
        <div class="links">
          <NuxtLink v-if="row.id" :to="{path:'/admin/succession',query:{focus:row.id}}">
            {{ t('succession.inspect') }}
          </NuxtLink>
          <NuxtLink v-if="['pair','resume'].includes(nextStep(row.state))" to="/admin/federation#partners">
            {{ t('monitor.partners') }}
          </NuxtLink>
          <NuxtLink v-else-if="row.visible && row.scope!=='storage' && ['issue','replace'].includes(nextStep(row.state))"
            :to="{path:'/admin/succession',query:{issue:row.hash}}">{{ t('succession.issue') }}</NuxtLink>
          <NuxtLink v-else-if="!row.id" to="/admin/federation#partners">{{ t('federation.preview') }}</NuxtLink>
        </div>
      </article>
    </section>
    <nav v-if="pages.length>1 || report?.next" class="bar">
      <button class="btn btn-secondary" :disabled="busy || pages.length===1" @click="pages.pop();load()">{{ t('common.previous') }}</button>
      <span>{{ pages.length }}</span>
      <button class="btn btn-secondary" :disabled="busy || !report?.next" @click="forward">{{ t('common.next') }}</button>
    </nav>
  </div>
</template>

<script setup lang="ts">
import type { MonitorPage } from '~~/server/federation/monitor';
import { canRequestCheck, nextStep, reasons, type Diagnosis } from '~~/shared/utils/federationMonitor';

const {t,locale}=useI18n();
const url='/api/admin/federation/monitor';
const guide=ref<{dismiss:()=>void}|null>(null);
const metrics=['attention','verified','all'] as const;
const filter=ref<Diagnosis|'all'|'attention'>('attention');
const query=ref(''),search=ref(''),message=ref('');
const report=ref<MonitorPage|null>(null);
const pages=ref<MonitorPage['next'][]>([null]);
const selected=ref<string[]>([]),refused=ref<string[]>([]);
const busy=ref(false),error=ref(false);
const eligible=computed(()=>Array.from(new Set(report.value?.rows
  .filter(row=>row.id && canRequestCheck(row.state)).map(row=>row.id))));
function label(state:Diagnosis) {
  return t((['local','single','untracked','large','stale','closed','invalid'].includes(state)?'monitor.':'protection.')+state);
}

function choose(key:typeof filter.value) {
  filter.value=key;
  search.value=query.value;
  pages.value=[null];
  void load();
}
function forward() {
  if (!report.value?.next) return;
  pages.value.push(report.value.next);
  void load();
}
async function load() {
  if (busy.value) return;
  busy.value=true;
  error.value=false;
  message.value='';
  selected.value=[];
  refused.value=[];
  report.value=null;
  try {
    report.value=await $fetch<MonitorPage>(url,{method:'POST',body:{
      action:'list',filter:filter.value,search:search.value,after:pages.value.at(-1),
    }});
  } catch { error.value=true; }
  finally { busy.value=false; }
}
async function recheck() {
  if (busy.value || !selected.value.length) return;
  busy.value=true;
  error.value=false;
  message.value='';
  refused.value=[];
  try {
    const result=await $fetch<{queued:string[],refused:string[]}>(url,{
      method:'POST',body:{action:'recheck',ids:selected.value},
    });
    refused.value=result.refused;
    selected.value=[];
    message.value=t('monitor.result',{queued:result.queued.length,refused:result.refused.length});
  } catch { error.value=true; }
  finally { busy.value=false; }
}
onMounted(()=>load());
</script>

<style scoped>
.coverage { display:grid; gap:16px; max-width:980px; container-type:inline-size; overflow-wrap:anywhere; }
.coverage > * { min-width:0; }
header { position:relative; isolation:isolate; color:white; background:#061932; padding:24px; border-radius:14px; overflow:hidden; }
header::before { content:''; position:absolute; inset:0; z-index:-1; background:linear-gradient(90deg,#03152cef, #03152cc4 48%,transparent 90%),url('/images/federation/union.webp') 70% 48% / cover; }
header:dir(rtl)::before { transform:scaleX(-1); }
h1 { margin-block:14px 6px; font:600 clamp(24px,3.4cqw,34px)/1.15 var(--display); }
header p { max-width:min(53%,55ch); font-size:14px; color:#e4edf5; }
.metrics { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; }
.metric { text-align:start; display:grid; align-content:space-between; gap:4px; padding:14px 18px; font-size:14px; }
.metric strong { font-size:26px; }
.metric[aria-pressed=true] { border-color:var(--tone); box-shadow:inset 0 -3px var(--tone); }
.metric.attention strong,.status { color:light-dark(#914908,#ffbf70); }
.metric.verified strong,[data-state=verified] .status { color:light-dark(#087966,#64dbc9); }
[data-state=local] .status,[data-state=closed] .status { color:inherit; }
.tools,.bar,label,.links { display:flex; flex-wrap:wrap; gap:10px; align-items:center; font-size:14px; }
.tools { align-items:end; }
.tools label { display:grid; flex:1 1 190px; min-width:0; gap:6px; }
.input { width:100%; min-width:0; }
.bar { justify-content:space-between; }
.batch,article { padding:16px; }
article { display:grid; align-items:center; grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) minmax(0,.65fr); gap:18px; font-size:14px; }
article+article,.batch+article { border-top:1px solid rgb(var(--line)); }
.info { display:grid; gap:6px; min-width:0; }
code,article p,article label { color:rgb(var(--ink-2)); }
code { font-size:12px; }
.status { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.links { justify-content:end; text-align:end; }
.links a { text-decoration:underline; text-underline-offset:3px; }
.btn { white-space:normal; height:auto; }
p:empty { display:none; }
@container (max-width:720px) {
  .tools label { flex-basis:100%; }
  .tools button { flex:1 1 125px; }
  article { grid-template-columns:1fr; gap:12px; }
  .links { justify-content:start; text-align:start; }
  .metrics { gap:6px; }
  .metric { padding:10px; font-size:13px; }
  header { padding:18px; background:#03152c; }
  header::before { opacity:.55; }
  header p { max-width:100%; }
}
</style>
