<template>
  <details class="card capacity" @toggle="toggle">
    <summary>
      <span>{{ t('capacity.title') }}</span>
      <span class="meter">{{ t('capacity.disk') }} · <bdi>{{ volume(summary.used) }} / {{ volume(summary.policy.disk * 1048576) }}</bdi></span>
    </summary>
    <form class="space-y-4" @submit.prevent="save">
      <FeatureHint v-if="open" ref="guide" feature="capacity"><strong>{{ t('common.save') }}</strong></FeatureHint>
      <p>{{ t('capacity.help') }}</p>
      <div class="grid-fields">
        <label v-for="name in fields" :key="name">
          <span>{{ t('capacity.'+name) }} <small v-if="name!=='parallel'">· {{ t(name==='disk'?'capacity.mib':'capacity.rate') }}</small></span>
          <input v-model.number="draft[name]" class="input" type="number" step="1" :name="name" required
            :min="name==='parallel'?1:0" :max="name==='parallel'?4:name==='disk'?1048576:102400" :disabled="busy" />
        </label>
      </div>
      <p class="note">{{ t('capacity.burst') }}</p>
      <div class="controls">
        <button type="submit" class="btn btn-primary" :disabled="busy || same">{{ t('common.save') }}</button>
        <span v-if="failed" role="alert">{{ t('capacity.conflict') }}</span>
      </div>
      <div class="counters">
        <div v-for="side in sides" :key="side">
          <strong>{{ t('capacity.'+side) }}</strong>
          <dl>
            <div v-for="field in totals" :key="field">
              <dt>{{ t('capacity.'+field) }}</dt>
              <dd dir="auto">{{ field==='bytes' || field==='useful' ? volume(summary[side][field]) : summary[side][field].toLocaleString(locale) }}</dd>
            </div>
          </dl>
        </div>
      </div>
      <p>{{ t('capacity.parallel') }} · {{ summary.active }} / {{ summary.policy.parallel }}</p>
    </form>
  </details>
</template>

<script setup lang="ts">
import type { CapacityReport, Policy } from '~~/server/federation/capacity';
import { useNotificationStore } from '~/stores/notifications';

const props=defineProps<{summary:CapacityReport}>();
const emit=defineEmits<{saved:[report:CapacityReport];toggle:[open:boolean]}>();
const {t,locale}=useI18n();
const notices=useNotificationStore();
const fields=['input','output','peer','restore','disk','parallel'] as const;
const sides=['input','output'] as const;
const totals=['bytes','useful','attempts','delayed','errors','waiting'] as const;
const open=ref(false),busy=ref(false),failed=ref(false);
const guide=ref<{dismiss:()=>void}|null>(null);
const draft=ref<Policy>({...props.summary.policy});
const same=computed(()=>fields.every(name=>draft.value[name]===props.summary.policy[name]));
const volume=(bytes:number)=>(bytes/1048576).toLocaleString(locale.value,{maximumFractionDigits:4})+' '+t('capacity.mib');
watch(()=>props.summary.revision,()=>{ draft.value={...props.summary.policy}; failed.value=false; });
function toggle(event:Event) {
  open.value=(event.currentTarget as HTMLDetailsElement).open;
  emit('toggle',open.value);
}
async function save() {
  if (busy.value || same.value) return;
  busy.value=true;
  failed.value=false;
  try {
    const report=await $fetch<CapacityReport>('/api/admin/federation/capacity',{
      method:'POST',body:{policy:draft.value,revision:props.summary.revision},
    });
    emit('saved',report);
    guide.value?.dismiss();
    notices.success(t('common.saved'));
  } catch { failed.value=true; }
  finally { busy.value=false; }
}
</script>

<style scoped>
.capacity { padding:18px var(--inset,20px); min-width:0; font-size:14px; overflow-wrap:anywhere; }
summary { cursor:pointer; font-weight:650; font-size:16px; }
.meter { display:inline-block; margin-inline-start:10px; color:rgb(var(--ink-2)); font-size:13px; font-weight:500; }
form { margin-top:18px; }
.grid-fields,.counters { display:grid; gap:16px; grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr)); }
label { display:grid; gap:6px; align-content:end; font-weight:600; }
input { width:100%; min-width:0; font-weight:500; }
small,.note,dt { font-size:13px; color:rgb(var(--ink-2)); }
.controls,dl>div { display:flex; justify-content:space-between; flex-wrap:wrap; gap:10px; align-items:center; }
.counters>div { background:rgb(var(--ink-2) / .055); padding:14px; border-radius:10px; }
dl { margin-top:8px; }
dd { font-variant-numeric:tabular-nums; }
[role=alert] { color:rgb(var(--danger)); }
@media(max-width:600px) { .meter { display:block; margin:6px 0 0; } }
</style>
