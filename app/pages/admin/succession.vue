<template>
  <div class="succession">
    <NuxtLink to="/admin/federation" class="inline-flex items-center gap-2 text-sm">
      <Icon name="ph:arrow-left" class="rtl:-scale-x-100" />{{ t('federation.label') }}
    </NuxtLink>
    <NuxtLink v-if="data && !data.disabled" to="/admin/coverage" class="inline-flex items-center gap-2 text-sm">
      <Icon name="ph:shield-check" />{{ t('monitor.title') }}
    </NuxtLink>
    <header>
      <h1>{{ t('succession.title') }}</h1>
      <p>{{ t('succession.help') }}</p>
    </header>
    <p v-if="data?.disabled" role="alert">{{ t('federation.blocked') }}</p>
    <p v-if="!data?.localValid" role="alert">{{ t('federation.canaryRequired') }}</p>
    <FeatureHint feature="protection"><strong>{{ t('protection.title') }}</strong></FeatureHint>
    <ProtectionPanel ref="panel" :blocked="!data || data.disabled || !data.localValid" />
    <form class="card p-5 space-y-4" @submit.prevent="run">
      <label>{{ t('succession.step') }}
        <select v-model="action" class="input" :disabled="busy">
          <option v-for="name in steps" :key="name" :value="name">{{ t('succession.'+name) }}</option>
        </select>
      </label>
      <p v-if="action==='seal' || action==='deposit'" class="text-sm">{{ t('protection.strict') }}</p>
      <p v-if="action==='align'" class="text-sm">{{ t('succession.alignHelp') }}</p>
      <fieldset class="space-y-4 min-w-0" :disabled="busy" @input="reset">
        <label v-if="usesId">{{ t('succession.case') }}
          <input v-model.trim="caseId" dir="ltr" class="input" required list="cases" autocomplete="off" />
          <datalist id="cases"><option v-for="item in cases" :key="item" :value="item" /></datalist>
        </label>
        <label v-if="needsPin">{{ t('succession.pin') }}
          <input v-model.trim="pin" dir="ltr" class="input" required autocomplete="off" spellcheck="false" />
        </label>
        <label v-if="needsPin || action==='align'">{{ t(action==='align'?'succession.approval':'succession.document') }}
          <textarea v-model.trim="documentText" dir="ltr" class="input" required spellcheck="false" maxlength="990000" />
        </label>
        <template v-if="issuing || action==='hold' || action==='deposit'">
          <div class="fields">
            <label v-for="n in issuing ? 2 : 1" :key="n">
              {{ issuing ? t('succession.keeper')+' '+n : t('succession.origin') }}
              <select v-model="links[n-1]" class="input" required>
                <option value="" disabled>—</option>
                <option v-for="peer in active" :key="peer.id" :value="peer.id">{{ peer.host }}</option>
              </select>
            </label>
          </div>
        </template>
        <div v-if="issuing || action==='approve' || action==='deliver'" class="fields">
          <label v-for="n in 2" :key="n">
            {{ t('succession.'+(issuing?'keeperKey':action==='approve'?'target':'approval')) }} {{ n }}
            <textarea v-if="action==='deliver'" v-model.trim="approvals[n-1]" class="input" required dir="ltr" spellcheck="false" />
            <input v-else v-model.trim="identities[n-1]" class="input" required dir="ltr" autocomplete="off" spellcheck="false" />
          </label>
        </div>
        <template v-if="issuing">
          <div v-for="(group,i) in groups" :key="i" class="fields">
            <label>{{ t('protection.operator') }} {{ i+1 }}
              <input v-model.trim="group.operator" class="input" required dir="ltr" maxlength="63" pattern="[a-zA-Z0-9][a-zA-Z0-9.\-]*" />
            </label>
            <label>{{ t('protection.zone') }} {{ i+1 }}
              <input v-model.trim="group.zone" class="input" required dir="ltr" maxlength="63" pattern="[a-zA-Z0-9][a-zA-Z0-9.\-]*" />
            </label>
          </div>
          <p class="text-sm">{{ t('protection.labels') }}</p>
        </template>
        <div v-if="issuing" class="fields">
          <label>{{ t('succession.days') }}<input v-model.number="days" type="number" min="1" max="366" class="input" required /></label>
          <label v-if="action==='issue'">{{ t('succession.wait') }}<input v-model.number="waitHours" type="number" min="1" max="720" class="input" required /></label>
        </div>
        <label v-if="action==='deliver'">{{ t('succession.target') }}
          <input v-model.trim="to" dir="ltr" class="input" required autocomplete="off" spellcheck="false" />
        </label>
        <label v-if="action==='seal'">{{ t('protection.hash') }}
          <input v-model.trim="hashes" class="input" dir="ltr" required pattern="[0-9a-fA-F]{40}" />
        </label>
        <div v-if="action==='seal'" class="space-y-2">
          <label class="artwork-option">
            <input v-model="illustrated" type="checkbox" aria-describedby="artwork-help" />
            {{ t('protection.includeImages') }}
          </label>
          <p id="artwork-help" class="text-sm text-text-secondary">{{ t('protection.imageHelp') }}</p>
        </div>
        <p v-if="incomingArt" class="text-sm font-semibold">{{ t('protection.illustrated') }}</p>
        <label v-if="action==='issue'||action==='approve'||action==='deliver'">{{ t('succession.hashes') }}
          <textarea v-model.trim="hashes" class="input" dir="ltr" required spellcheck="false" />
        </label>
        <label v-if="action==='receive'">{{ t('federation.receive') }}
          <select v-model="destination" required class="input">
            <option value="" disabled>—</option>
            <option v-for="category in data?.categories" :key="category.id" :value="category.id">{{ category.name }}</option>
          </select>
        </label>
      </fieldset>
      <button type="submit" class="btn btn-primary" :disabled="busy || blocked">
        {{ t('succession.'+action) }}
      </button>
      <p v-if="failed" role="alert">{{ t(overloaded?'capacity.busy':'succession.error') }}</p>
    </form>
    <section v-for="(value,i) in packets" :key="i" class="card p-5 space-y-3">
      <label>{{ t('succession.keeper') }} {{ i+1 }}
        <textarea class="input" readonly dir="ltr" :value="value" spellcheck="false" />
      </label>
      <button type="button" class="btn btn-secondary" @click="copy(value)">{{ t('common.copy') }}</button>
    </section>
    <section v-if="result" class="card p-5 space-y-3" role="status">
      <strong>{{ t('succession.result') }}</strong>
      <p v-if="result.readyAt">{{ t('succession.ready') }} · {{ new Date(result.readyAt).toLocaleString(locale) }}</p>
      <p v-if="result.bytes">{{ formatSize(result.bytes) }}</p>
      <p v-if="result.accepted !== undefined">{{ t('federation.pending') }} · +{{ result.accepted }}</p>
      <p v-for="line in result.report" :key="line.hash">
        <code dir="ltr">{{ line.hash }}</code> · {{ t('succession.'+line.reason) }}
      </p>
      <template v-if="result.decision">
        <p v-for="(key,i) in result.decision.targets" :key="key">{{ t('succession.target') }} {{ i+1 }} · <code dir="ltr">{{ key }}</code></p>
        <p><code v-for="item in result.decision.hashes" :key="item" class="block" dir="ltr">{{ item }}</code></p>
      </template>
      <template v-if="output">
        <textarea class="input" :aria-label="t('succession.document')" readonly dir="ltr" :value="output" spellcheck="false" />
        <button type="button" class="btn btn-secondary" @click="copy(output)">{{ t('common.copy') }}</button>
      </template>
      <ul v-if="result.ids?.length">
        <li v-for="item in result.ids" :key="item">
          <button type="button" class="underline" dir="ltr" @click="caseId=item;action='inspect'">{{ item }}</button>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import ProtectionPanel from '~/components/admin/ProtectionPanel.vue';
import type { ProtectionOutcome } from '~~/server/federation/storage';
import { formatSize } from '~/utils/format';
import type { Outcome } from '~~/server/federation/succession';
import { useNotificationStore } from '~/stores/notifications';

const { t,locale }=useI18n();
const notices=useNotificationStore();
const {data}=await useFetch('/api/admin/federation');
const steps=['identity','issue','hold','inspect','incident','approve','align','deliver','simulate','receive','withdraw','notice','seal','deposit'] as const;
const action=ref<typeof steps[number]>('identity');
const panel=ref<InstanceType<typeof ProtectionPanel>>();
const packets=ref<string[]>([]);
const illustrated=ref(false);
const issuing=computed(()=>action.value==='issue'||action.value==='seal');
const createGroups=()=>[{operator:'',zone:''},{operator:'',zone:''}];
const groups=ref(createGroups());
const active=computed(()=>data.value?.links.filter(p=>p.host && p.verified && p.state==='active'));
const blocked=computed(()=>!data.value || (!['notice','withdraw'].includes(action.value) &&
  (data.value.disabled || !data.value.localValid)));
const usesId=computed(()=>['inspect','incident','approve','align','deliver','withdraw'].includes(action.value));
const needsPin=computed(()=>['hold','simulate','receive','notice','deposit'].includes(action.value));
const caseId=ref(''),pin=ref(''),documentText=ref(''),destination=ref(''),hashes=ref(''),to=ref('');
const incomingArt=computed(()=>{
  if (action.value!=='deposit') return false;
  try { return JSON.parse(documentText.value)?.grant?.body?.kind==='illustrated-v1'; }
  catch { return false; }
});
const days=ref(90),waitHours=ref(24);
const cases=ref<string[]>([]);
const identities=ref(['','']),links=ref(['','']),approvals=ref(['','']);
const busy=ref(false),failed=ref(false),overloaded=ref(false);
const result=ref<Outcome|null>(null);
const output=computed(()=>result.value?.publicKey || (result.value?.artifact ? JSON.stringify(result.value.artifact) : ''));
function reset() { packets.value=[]; result.value=null; failed.value=false; }
watch(action,(next,old)=>{
  reset();
  if (next==='receive' && old==='simulate') return;
  groups.value=createGroups();
  illustrated.value=false;
  documentText.value='';
  identities.value=['',''];
  approvals.value=['',''];
  links.value=['',''];
  hashes.value='';
  to.value='';
});
const {pending,issue}=useRoute().query;
onMounted(async()=>{
  if (typeof pending==='string' && /^[a-f0-9]{40}$/.test(pending)) {
    action.value='seal';
    await nextTick();
    hashes.value=pending;
  } else if (typeof issue==='string' && /^[a-f0-9]{40}$/.test(issue)) {
    action.value='issue';
    await nextTick();
    hashes.value=issue;
  }
});
async function copy(value:string) {
  try { await navigator.clipboard.writeText(value); notices.success(t('common.copied')); }
  catch { notices.error(t('common.error')); }
}
function command() {
  const cmd=action.value;
  const base={action:cmd,confirm:true};
  const items=hashes.value.toLowerCase().split(/\s+/);
  const id=caseId.value;
  switch (cmd) {
    case 'identity': return {action:cmd};
    case 'inspect': return {action:cmd,id};
    case 'deposit': return {...base,link:links.value[0],pin:pin.value,packet:JSON.parse(documentText.value)};
    case 'seal': return {...base,keepers:identities.value,groups:groups.value,links:links.value,hash:items[0],days:days.value,
      ...(illustrated.value ? {illustrated:true} : {})};
    case 'issue': return {...base,groups:groups.value,keepers:identities.value,links:links.value,hashes:items,days:days.value,waitHours:waitHours.value};
    case 'hold': return {...base,link:links.value[0],pin:pin.value,grant:JSON.parse(documentText.value)};
    case 'incident': case 'withdraw': return {...base,id};
    case 'approve': return {...base,id,targets:identities.value,hashes:items};
    case 'align': return {...base,id,approval:JSON.parse(documentText.value)};
    case 'deliver': return {...base,id,to:to.value,hashes:items,approvals:approvals.value.map(v=>JSON.parse(v))};
    case 'simulate': return {action:cmd,pin:pin.value,packet:JSON.parse(documentText.value)};
    case 'receive': return {...base,pin:pin.value,packet:JSON.parse(documentText.value),destination:destination.value};
    case 'notice': {
      const {grant,notice}=JSON.parse(documentText.value);
      return {...base,pin:pin.value,grant,notice};
    }
  }
}
async function run() {
  if (blocked.value || busy.value) return;
  const withArt=(action.value==='seal' && illustrated.value) || incomingArt.value;
  if (!['identity','inspect','simulate'].includes(action.value) &&
      !window.confirm([t('succession.'+action.value),withArt && t('protection.illustrated'),
        t('succession.confirm')].filter(Boolean).join('\n'))) return;
  busy.value=true;
  reset();
  try {
    if (action.value==='seal' || action.value==='deposit') {
      const response=await $fetch<ProtectionOutcome>('/api/admin/federation/protection',{method:'POST',body:command()});
      packets.value=response.packets?.map(p=>JSON.stringify(p)) ?? [];
      if (action.value==='deposit') notices.success(t('protection.saved'));
      await panel.value?.load(0);
      return;
    }
    result.value=await $fetch<Outcome>('/api/admin/federation/succession',{method:'POST',body:command()});
    if (['issue','withdraw','notice'].includes(action.value)) await panel.value?.load(0);
    if (result.value.ids) cases.value=result.value.ids;
  } catch (error) {
    overloaded.value=error instanceof Error && 'statusCode' in error && error.statusCode===429;
    failed.value=true;
  }
  finally { busy.value=false; }
}
</script>

<style scoped>
.succession { display:grid; gap:18px; max-width:980px; min-width:0; overflow-wrap:anywhere; }
header { background:linear-gradient(90deg,#051224 0%,#051224cd 43%,transparent 72%),url('/images/federation/union.webp') right center/cover; padding:32px; border-radius:14px; color:white; }
header h1 { font:700 clamp(24px,3vw,34px)/1.2 var(--display); }
header p { max-width:48%; margin-top:10px; }
header:dir(rtl) { background:#051224; }
header:dir(rtl) p { max-width:none; }
.fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr)); gap:14px; }
label { display:grid; gap:6px; font-size:14px; font-weight:600; min-width:0; }
.artwork-option { display:flex; align-items:center; gap:10px; cursor:pointer; }
.artwork-option input { width:18px; height:18px; flex-shrink:0; }
.input { width:100%; min-width:0; font-weight:400; }
textarea.input { height:96px; font:13px/1.45 monospace; resize:vertical; }
[role=alert] { color:rgb(var(--danger)); }
button { white-space:normal; height:auto; }
@media (max-width:680px) {
  header, header:dir(rtl) {
    padding:38vw 18px 18px;
    background:linear-gradient(transparent 20vw,#051224 39vw), url('/images/federation/union.webp') right top / auto 40vw no-repeat #051224;
  }
  header p { max-width:none; }
  .succession { grid-template-columns:minmax(0,1fr); }
}
</style>
