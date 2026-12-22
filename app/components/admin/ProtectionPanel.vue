<template>
  <section class="card panel p-5 space-y-3">
    <div class="bar">
      <h2 class="font-bold text-lg flex items-center gap-2">
        <Icon name="ph:shield-check-duotone" />{{ t('protection.title') }}
      </h2>
      <button v-if="focus" type="button" class="btn btn-secondary" :disabled="busy" @click="focus='';load(0)">
        {{ t('monitor.all') }}
      </button>
      <button type="button" class="btn btn-secondary" :disabled="busy" @click="load()">
        <Icon name="ph:arrow-clockwise" />{{ t('common.refresh') }}
      </button>
    </div>
    <p v-if="error" role="alert">{{ t('succession.error') }}</p>
    <p v-if="!busy && !error && !reports.length">{{ t('protection.empty') }}</p>
    <p v-if="reports.length" class="text-text-secondary">{{ t('protection.scope') }}</p>
    <article v-for="item in reports" :key="item.id" class="space-y-3">
      <div class="bar">
        <strong>{{ t(item.results[0]?.images ? 'protection.illustrated' : 'protection.'+item.scope) }}</strong>
        <code dir="ltr">{{ item.id }}</code>
      </div>
      <div v-for="row in item.results" :key="row.hash" class="record space-y-2" :class="{ good:row.state==='verified' }">
        <div class="bar">
          <strong>{{ row.copies }}/2 · {{ t('protection.'+row.state) }}</strong>
          <code class="hash" dir="ltr">{{ row.hash }}</code>
        </div>
        <div class="pair">
          <div v-for="(check,i) in item.checks" :key="i">
            <Icon :name="check.hashes.includes(row.hash)?'ph:check-circle-fill':'ph:minus-circle'" />
            {{ check.operator || '—' }} · {{ check.zone || '—' }}
            <div class="text-text-secondary">{{ date(check.checked) }}</div>
          </div>
        </div>
        <div>{{ t('protection.current') }} · <code dir="ltr" :title="row.revision || ''">{{ row.revision?.slice(0,12) || '—' }}</code></div>
        <div>{{ t('protection.last') }} · <code dir="ltr" :title="row.previous || ''">{{ row.previous?.slice(0,12) || '—' }}</code> · {{ date(row.confirmed) }}</div>
        <p v-if="row.state==='lost' || row.state==='changed'">{{ t('protection.repair') }}</p>
      </div>
      <p v-if="item.results[0]?.state==='withdrawn'">{{ t('protection.ack') }} · {{ item.acknowledgements }}/2</p>
      <div class="bar">
        <button type="button" class="btn btn-secondary" :disabled="busy || blocked" @click="act('recheck',item.id)">
          {{ t('protection.recheck') }}
        </button>
        <button v-if="item.scope==='storage' && !item.released && item.results[0]?.state==='verified'" type="button"
          class="btn btn-primary" :disabled="busy || blocked" @click="act('publish',item.id)">{{ t('protection.publish') }}</button>
        <button v-if="item.scope==='storage' && item.results[0]?.state!=='withdrawn'" type="button"
          class="btn btn-secondary" :disabled="busy" @click="act('cancel',item.id)">{{ t('protection.cancel') }}</button>
      </div>
    </article>
    <div v-if="page || more" class="bar">
      <button type="button" class="btn btn-secondary" :disabled="busy || !page" @click="load(page-1)">{{ t('common.previous') }}</button>
      <button type="button" class="btn btn-secondary" :disabled="busy || !more" @click="load(page+1)">{{ t('common.next') }}</button>
    </div>
    <p v-if="message" role="status">{{ message }}</p>
  </section>
</template>
<script setup lang="ts">
import type { ProtectionReport } from '~~/server/federation/protection';
import type { ProtectionOutcome } from '~~/server/federation/storage';

defineProps<{blocked:boolean}>();
const {t,locale}=useI18n();
const page=ref(0),more=ref(false),loading=ref(false),acting=ref(false),error=ref(false),message=ref('');
// The succession form also refreshes this panel. That must not re-enable the
// buttons while an action is still running.
const busy=computed(()=>loading.value || acting.value);
const requested=useRoute().query.focus;
const focus=ref(typeof requested==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requested)?requested:'');
const reports=ref<ProtectionReport[]>([]);
const date=(time:number|null)=>time?new Date(time).toLocaleString(locale.value):'—';
const url='/api/admin/federation/protection';
let version=0;

async function load(index=page.value) {
  const request=++version;
  loading.value=true;
  error.value=false;
  message.value='';
  try {
    const data=await $fetch<ProtectionOutcome>(url,{method:'POST',body:{action:'status',page:index,focus:focus.value || undefined}});
    if (version!==request) return;
    reports.value=data.reports ?? [];
    page.value=index;
    more.value=!!data.more;
  } catch {
    if (version===request) {error.value=true;reports.value=[];}
  } finally { if (version===request) loading.value=false; }
}
async function act(action:'recheck'|'publish'|'cancel',id:string) {
  if (busy.value || (action!=='recheck' && !window.confirm(t('protection.'+action)+'\n'+t('succession.confirm')))) return;
  acting.value=true;
  message.value='';
  try {
    await $fetch(url,{method:'POST',body:{action,id,...(action==='recheck'?{}:{confirm:true})}});
    await load();
    if (!error.value && action==='recheck') message.value=t('protection.queued');
  } catch { reports.value=[];error.value=true; }
  finally { acting.value=false; }
}
let timer:ReturnType<typeof setInterval>;
onMounted(()=>{
  void load();
  timer=setInterval(()=>{ if (!busy.value && !document.hidden && reports.value.length) void load(); },60000);
});
onBeforeUnmount(()=>clearInterval(timer));
defineExpose({load});
</script>
<style scoped>
.panel { font-size:14px; min-width:0; overflow-wrap:anywhere; }
.bar { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; }
.pair { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr)); gap:8px; }
article { border-top:1px solid rgb(var(--border)); padding-top:16px; }
.record { padding:14px; border-inline-start:3px solid #d88a21; border-radius:6px; background:#de8e2010; }
.good { border-color:#159986; background:#15998610; }
code { font-size:12px; }
.hash { font-size:11px; letter-spacing:-.02em; }
button { white-space:normal; height:auto; }
</style>
