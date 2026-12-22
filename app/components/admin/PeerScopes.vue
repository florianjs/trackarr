<template>
  <details v-if="partners.length" class="card pilot" @toggle="toggle">
    <summary><Icon name="ph:users-three" /> {{ t('peerPilot.title') }} · {{ total }}</summary>
    <div class="space-y-4 mt-4">
      <FeatureHint v-if="open && !hideHint" ref="guide" feature="peerScopes">
        <strong>{{ t('peerPilot.offer') }}</strong>
      </FeatureHint>
      <p>{{ t('peerPilot.preview') }}</p>
      <p>{{ t('peerPilot.admin') }}</p>
      <section v-for="partner in partners" :key="partner.id" class="space-y-3">
        <h4><bdi>{{ partner.host || t('federation.missing') }}</bdi></h4>
        <div v-for="scope in partner.peerScopes" :key="scope.id" class="row">
          <span>{{ categories.find(c=>c.id===scope.categoryId)?.name }}</span>
          <button type="button" class="btn btn-secondary" :disabled="busy" @click="change(partner,scope.id)">
            {{ t('peerPilot.close') }}
          </button>
        </div>
        <div v-if="partner.host && partner.verified && valid && remaining(partner).length" class="row">
          <select v-model="selected[partner.id]" class="input" :aria-label="t('federation.share')+' '+partner.host" :disabled="busy">
            <option :value="undefined" disabled>{{ t('peerPilot.category') }}</option>
            <option v-for="c in remaining(partner)" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
          <button type="button" class="btn btn-secondary" :disabled="busy || !selected[partner.id]" @click="change(partner)">
            {{ t('peerPilot.offer') }}
          </button>
        </div>
      </section>
      <p v-if="failed" role="alert">{{ t('peerPilot.error') }}</p>
      <p v-if="saved" role="status">{{ t('common.saved') }}</p>
    </div>
  </details>
</template>
<script setup lang="ts">
type Partner={id:string;generation:string|null;host:string|null;state:string;verified:boolean;
  savedExports:string[];savedDestination:string|null;peerScopes:{id:string;categoryId:string}[]};
const props=defineProps<{links:Partner[];categories:{id:string;name:string}[];valid:boolean;hideHint:boolean}>();
const emit=defineEmits<{saved:[];toggle:[value:boolean]}>();
const {t}=useI18n();
const guide=ref<{dismiss:()=>void}|null>(null);
const selected=reactive<Record<string,string|undefined>>({});
const open=ref(false),busy=ref(false),failed=ref(false),saved=ref(false);
const partners=computed(()=>props.links.filter(p=>p.state==='active' && (p.peerScopes.length || (p.host && p.verified && props.valid))));
const total=computed(()=>partners.value.reduce((n,p)=>n+p.peerScopes.length,0));
const remaining=(p:Partner)=>props.categories.filter(c=>(p.savedExports.includes(c.id) || c.id===p.savedDestination) &&
  !p.peerScopes.some(s=>s.categoryId===c.id));
function toggle(event:Event) {
  open.value=(event.currentTarget as HTMLDetailsElement).open;
  emit('toggle',open.value);
}
onBeforeUnmount(()=>emit('toggle',false));
async function change(p:Partner,id?:string) {
  const categoryId=id?p.peerScopes.find(s=>s.id===id)?.categoryId:selected[p.id];
  const name=props.categories.find(c=>c.id===categoryId)?.name;
  if (busy.value || !name || !window.confirm([p.host,name,t(id?'peerPilot.closeConfirm':'peerPilot.admin')].join('\n'))) return;
  busy.value=true;
  failed.value=saved.value=false;
  try {
    await $fetch('/api/admin/federation/peer-scopes',{method:'POST',body:id?
      {action:'close',linkId:p.id,scope:id}:
      {action:'open',linkId:p.id,generation:p.generation,categoryId,confirm:true}});
    selected[p.id]=undefined;
    saved.value=true;
    guide.value?.dismiss();
    emit('saved');
  } catch { failed.value=true; }
  finally { busy.value=false; }
}
</script>
<style scoped>
.pilot { padding:18px var(--inset,18px); font-size:14px; overflow-wrap:anywhere; }
summary,h4 { font-weight:600; }
summary { cursor:pointer; font-size:16px; }
p { color:rgb(var(--ink-2)); }
section { padding-top:14px; border-top:1px solid rgb(var(--line)); }
.row { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; }
select { min-width:0; flex:1 1 220px; max-width:100%; }
.btn { white-space:normal; height:auto; }
</style>
