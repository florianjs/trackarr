<template>
  <section v-if="offers.length || (failed && admin)" class="card peer-choices mt-5 mb-6" :aria-label="t('peerPilot.title')">
    <header>
      <h2><Icon name="ph:users-three" /> {{ t('peerPilot.title') }}</h2>
      <p>{{ t('peerPilot.preview') }}</p>
    </header>
    <div class="card-body space-y-4">
      <FeatureHint v-if="admin && offers.length" ref="guide" feature="peerChoice">
        <strong>{{ t('peerPilot.review') }}</strong>
      </FeatureHint>
      <p>{{ t('peerPilot.scope',{days:participationDays}) }}</p>
      <article v-for="item in offers" :key="item.scope" class="space-y-3">
        <div class="row">
          <div>
            <h3><bdi>{{ item.partner || t('federation.missing') }}</bdi></h3>
            <span>{{ item.category }}</span>
          </div>
          <button v-if="item.choice" type="button" class="btn btn-secondary" :disabled="busy"
            @click="submit({action:'leave',choice:item.choice})">{{ t('peerPilot.leave') }}</button>
          <span v-else-if="item.occupied">{{ t('peerPilot.occupied') }}</span>
          <button v-else type="button" class="btn btn-secondary" :aria-expanded="review===item.scope" :disabled="busy"
            @click="review=review===item.scope?'':item.scope; guide?.dismiss()">{{ t('peerPilot.review') }}</button>
        </div>
        <p v-if="item.expires">{{ t('peerPilot.until',{date:new Date(item.expires).toLocaleString(locale)}) }}</p>
        <p v-if="!item.available">{{ t('federation.paused') }}</p>
        <div v-if="review===item.scope || item.choice" class="notice space-y-3">
          <p>{{ t('peerPilot.disclosure',{seconds:peerLifetimeSeconds}) }}</p>
          <p>{{ t('peerPilot.limits') }}</p>
          <p class="ratio-rule"><strong>{{ t('peerPilot.ratioTitle') }}</strong> {{ t('peerPilot.ratioRule') }}</p>
          <button v-if="!item.choice" type="button" class="btn btn-primary" :disabled="busy"
            @click="submit({action:'join',scope:item.scope,notice:pilotNotice,confirm:true})">{{ t('peerPilot.join') }}</button>
        </div>
      </article>
      <p v-if="failed" role="alert">{{ t('peerPilot.error') }}</p>
      <p v-if="saved" role="status">{{ t('common.saved') }}</p>
      <button type="button" class="btn btn-secondary" :disabled="busy" @click="submit({action:'list'})">
        <Icon name="ph:arrow-clockwise" />{{ t('common.refresh') }}
      </button>
    </div>
  </section>
</template>
<script setup lang="ts">
import type { PeerChoice } from '~~/server/federation/peerConsent';
import { participationDays, peerLifetimeSeconds, pilotNotice } from '~~/shared/utils/peerConsent';

// A former administrator, or one whose staff access waits for two-factor, only
// sees and can withdraw choices already made. Any other member sees nothing,
// not even a loading error about a trial they cannot join.
defineProps<{admin:boolean}>();
const {t,locale}=useI18n();
const guide=ref<{dismiss:()=>void}|null>(null);
const offers=ref<PeerChoice[]>([]);
const busy=ref(false),failed=ref(false),saved=ref(false),review=ref('');
const demo=useDemoMode();
type Command={action:'list'}|{action:'join';scope:string;notice:number;confirm:true}|{action:'leave';choice:string};
async function submit(body:Command) {
  if (busy.value || demo.value) return;
  failed.value=saved.value=false;
  busy.value=true;
  try {
    offers.value=await $fetch<PeerChoice[]>('/api/users/me/peer-choices',{method:'POST',body});
    review.value='';
    saved.value=body.action!=='list';
    if (saved.value) guide.value?.dismiss();
  } catch { failed.value=true; }
  finally { busy.value=false; }
}
onMounted(()=>submit({action:'list'}));
</script>
<style scoped>
.peer-choices { font-size:14px; overflow-wrap:anywhere; }
header { position:relative; isolation:isolate; padding:22px; background:#051932; color:white; }
header::before { content:''; position:absolute; inset:0; z-index:-1; background:linear-gradient(90deg,#03152cfa,#03152cd9 53%,#03152c33),url('/images/federation/union.webp') 70% 50% / cover; }
header:dir(rtl)::before { transform:scaleX(-1); }
header p { max-width:60ch; margin-top:6px; }
h2 { font:600 20px/1.3 var(--display); }
h3 { font-weight:600; }
article { border-top:1px solid rgb(var(--line)); padding-top:16px; }
.row { display:flex; gap:10px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
.row span,article p { color:rgb(var(--ink-2)); }
.notice { padding:12px 16px; border-inline-start:3px solid var(--tone); background:#1499860b; }
.ratio-rule strong { display:block; color:rgb(var(--ink)); margin-bottom:4px; }
.btn { white-space:normal; height:auto; }
@media (max-width:640px) { header::before { opacity:.55; } }
</style>
