<template>
  <div class="federation">
    <section class="summary" :data-scene="scene" aria-labelledby="federation-status">
      <div class="seascape" aria-hidden="true">
        <img :src="`/images/federation/${scene}.webp`" alt="" width="1620" height="540" />
      </div>
      <div class="summary-copy">
        <h2 id="federation-status" aria-live="polite">{{ t('federation.' + status) }}</h2>
        <p>{{ t(scene === 'canary' ? 'federation.incident' : 'federation.scope') }}</p>
        <div v-if="data && !data.disabled" class="mb-4 text-sm">
          {{ t('monitor.partners') }} · {{ activeCount }} &nbsp; {{ t('monitor.invites') }} · {{ data.invitations.length }}
        </div>
        <button class="btn" :disabled="busy" @click="refresh()">
          <Icon name="ph:arrow-clockwise" />{{ t('common.refresh') }}
        </button>
      </div>
    </section>

    <div v-if="data && !data.disabled" class="space-y-2">
      <nav class="flex flex-wrap gap-2" :aria-label="t('federation.label')">
        <NuxtLink to="/admin/rarity" class="btn btn-secondary">
          <Icon name="ph:pulse" aria-hidden="true" />{{ t('rarity.label') }}
        </NuxtLink>
        <NuxtLink to="/admin/coverage" class="btn btn-secondary">
          <Icon name="ph:shield-check" aria-hidden="true" />{{ t('monitor.title') }}
        </NuxtLink>
        <NuxtLink to="/admin/succession" class="btn btn-secondary" @click="guide?.dismiss()">
        <Icon name="ph:lighthouse" aria-hidden="true" />{{ t('succession.title') }}
        </NuxtLink>
        <NuxtLink to="/mod/pending" class="btn btn-secondary">
          <Icon name="ph:tray" aria-hidden="true" />{{ t('federation.pending') }}
        </NuxtLink>
        <a v-if="data.links.length" class="btn btn-secondary" href="#partners">{{ t('monitor.partners') }}</a>
        <a v-if="incidents.length" class="btn btn-secondary" href="#incidents">{{ t('monitor.incidents') }} · {{ incidents.length }}</a>
      </nav>
      <FeatureHint v-if="!capacityOpen && !scopesOpen" ref="guide" feature="succession">
        <strong>{{ t('succession.title') }}</strong>
      </FeatureHint>
    </div>
    <p v-if="error" role="alert">{{ t('common.error') }}</p>
    <p v-if="data && !data.disabled && !data.localValid" role="alert">{{ t('federation.canaryRequired') }}</p>
    <p v-if="data?.invalid" role="alert">{{ t('federation.invalid') }}</p>
    <FederationCapacity v-if="data?.capacity && !data.disabled" :summary="data.capacity" @saved="data.capacity=$event" @toggle="capacityOpen=$event" />
    <PeerScopes v-if="data && !data.disabled" :links="data.links" :categories="data.categories" :valid="data.localValid"
      :hide-hint="capacityOpen" @toggle="scopesOpen=$event" @saved="refresh()" />
    <section v-if="data && !data.disabled" id="partners" class="space-y-3">
      <ul v-if="incidents.length" id="incidents" class="card p-4 space-y-2 text-sm" :aria-label="t('monitor.incidents')">
        <li v-for="peer in incidents" :key="peer.id">
          <a :href="'#peer-'+peer.id" class="underline"><bdi>{{ peer.host || peer.id.slice(0,12) }}</bdi></a>
          · {{ t(peer.state==='quarantined'?'federation.quarantined':!peer.host?'federation.missing':failureLabel(peer.failureKind)) }}
        </li>
      </ul>
      <ul v-if="data.links.length" class="beams" :aria-label="t('monitor.partners')">
        <li v-for="peer in data.links" :key="peer.id">
          <a :href="'#peer-'+peer.id" :class="{connected:reachable(peer)}">
            <Icon name="ph:lighthouse" aria-hidden="true" /><i aria-hidden="true" />
            <span><bdi>{{ peer.host || peer.id.slice(0,12) }}</bdi>
              <small>{{ t(reachable(peer)?'monitor.reachable':!peer.host?'federation.missing':'federation.'+peer.state) }}</small>
            </span>
          </a>
        </li>
      </ul>
    </section>
    <details v-if="data && !data.disabled" class="card setup" :open="!data.links.length && !data.invitations.length">
      <summary>{{ t('federation.setup') }}</summary>
      <p>{{ t('federation.how') }}</p>
      <form class="invite" @submit.prevent="pair({ action: 'invite', from: from.toLowerCase(), to: to.toLowerCase(), address })">
        <label>{{ t('federation.localDomain') }}
          <input v-model.trim="from" dir="ltr" class="input" placeholder="a.example" required maxlength="253" />
        </label>
        <label>{{ t('federation.remoteDomain') }}
          <input v-model.trim="to" dir="ltr" class="input" placeholder="b.example" required maxlength="253" />
        </label>
        <label>{{ t('federation.pin') }}
          <input v-model.trim="address" dir="ltr" class="input" placeholder="203.0.113.8" required maxlength="15" />
        </label>
        <button class="btn btn-primary" :disabled="busy || data.invalid || !from || !to || !address || from === to">
          {{ t('federation.generate') }}
        </button>
      </form>
    </details>

    <form v-for="inv in data?.invitations" :key="inv.id" class="card setup pairing"
      @submit.prevent="pair({ action: 'pair', id: inv.id, code: codes[inv.id], fingerprint: prints[inv.id] })">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 dir="ltr">{{ inv.from }} ↔ {{ inv.to }} · {{ inv.address }}</h3>
        <small>{{ t('federation.expires') }} <time :datetime="inv.expiresAt">{{ formatTime(inv.expiresAt) }}</time></small>
      </div>
      <template v-if="inv.code">
        <p>{{ t('federation.exchange') }}</p>
        <div class="copy">
          <input class="input" dir="ltr" :aria-label="t('federation.myCode')" :value="inv.code" readonly @focus="selectCode" />
          <button type="button" class="btn btn-secondary" @click="copy(inv.code)">
            <Icon name="ph:copy" />{{ t('common.copy') }}
          </button>
        </div>
        <p>{{ t('federation.myPrint') }} <bdi dir="ltr">{{ inv.fingerprint.match(/.{4}/g)?.join(' ') }}</bdi></p>
        <div class="invite">
          <label>{{ t('federation.theirCode') }}
            <input v-model.trim="codes[inv.id]" class="input" dir="ltr" required maxlength="1024" autocomplete="off" spellcheck="false" />
          </label>
          <label>{{ t('federation.theirPrint') }}
            <input v-model.trim="prints[inv.id]" class="input" dir="ltr" required maxlength="40" autocomplete="off" spellcheck="false" />
          </label>
        </div>
      </template>
      <p v-else role="alert">{{ t('federation.invalid') }}</p>
      <div class="actions">
        <button v-if="inv.code && !data?.disabled" class="btn btn-primary" :disabled="busy || !codes[inv.id] || !prints[inv.id]">
          {{ t('federation.verify') }}
        </button>
        <button type="button" class="btn btn-secondary" :disabled="busy" @click="pair({ action: 'cancel', id: inv.id })">
          {{ t('common.cancel') }}
        </button>
      </div>
    </form>

    <details v-if="!data?.disabled" class="card setup">
      <summary>{{ t('federation.manual') }}</summary>
      <p>{{ t('federation.instructions') }}</p>
      <code dir="ltr">FEDERATION_PEERS=partner.example@203.0.113.8@&lt;64 hex&gt;</code>
    </details>

    <form v-for="link in data?.links" :id="'peer-'+link.id" :key="link.id" tabindex="-1" class="card" @submit.prevent="update(link.state === 'quarantined' ? 'resume' : 'activate', link)">
      <div class="card-header flex items-center justify-between gap-3">
        <h3 dir="ltr">{{ link.host || link.id.slice(0, 12) }} <small>{{ link.address }}</small></h3>
        <span class="state" :class="{ live: !data?.disabled && link.host && link.state === 'active' }">
          {{ t(!link.host ? 'federation.missing' : 'federation.' + link.state) }}
        </span>
      </div>
      <div v-if="link.state !== 'revoked'" class="card-body">
        <p v-if="link.state === 'quarantined'" role="alert" class="mb-4">{{ t('federation.canaryAlert') }}</p>
        <p v-else-if="link.state === 'active' && !link.verified" role="status" class="mb-4">{{ t('federation.checking') }}</p>
        <fieldset v-if="link.host" :disabled="busy || data?.disabled">
          <legend>{{ t('federation.share') }}</legend>
          <div class="choices">
            <label v-for="category in data?.categories" :key="category.id">
              <input v-model="link.exports" type="checkbox" :value="category.id" />
              {{ category.name }}
            </label>
          </div>
          <label class="block">
            {{ t('federation.receive') }}
            <select v-model="link.destination" class="input block mt-2">
              <option :value="null">{{ t('federation.off') }}</option>
              <option v-for="category in data?.categories" :key="category.id" :value="category.id">
                {{ category.name }}
              </option>
            </select>
          </label>
        </fieldset>
        <FederationPreview v-if="link.host && (link.exports.length || link.savedExports.length)"
          :policy="link.state === 'active' && link.generation ? { id:link.id,generation:link.generation } : undefined"
          :categories="data?.categories ?? []" :saved="link.savedExports" :selected="link.exports" :disabled="busy" />
        <p v-if="link.receiving && !link.destination && link.hiddenOnStop" role="alert" class="mt-4">
          {{ t('federation.hidden', { n: link.hiddenOnStop.toLocaleString(locale) }) }}
        </p>
        <div class="report">
          <span>{{ t('federation.sources', { n: link.count }) }}</span>
          <span v-if="link.destination" :class="{ danger: link.pending >= link.maxPending }">
            {{ t('federation.pending') }} · {{ link.pending }} / {{ link.maxPending }}
          </span>
          <span v-if="link.appliedPages">{{ t('federation.pages', { n: link.appliedPages.toLocaleString(locale) }) }}</span>
          <span v-if="link.syncedAt">{{ t('federation.last') }} <time :datetime="link.syncedAt">{{ formatTime(link.syncedAt) }}</time></span>
          <span v-if="link.receiving">{{ t('monitor.scan') }} · {{ link.scanAt ? formatTime(link.scanAt) : '—' }}</span>
          <span>{{ t('capacity.input') }} · {{ formatSize(link.receivedBytes) }}</span>
          <span>{{ t('capacity.output') }} · {{ formatSize(link.sentBytes) }}</span>
          <span v-if="link.skipped">{{ t('federation.skipped', { n: link.skipped }) }}</span>
        </div>
        <div v-if="link.failed" class="retry" role="status">
          <strong>{{ t(failureLabel(link.failureKind)) }}</strong>
          <span v-if="link.waitingMinutes">{{ t('federation.waiting', { n: link.waitingMinutes.toLocaleString(locale) }) }}</span>
          <span v-if="link.retryAt">{{ t('federation.retry', { time: formatTime(link.retryAt) }) }}</span>
        </div>
        <div class="actions">
          <button v-if="link.host && !data?.disabled" class="btn btn-primary" :disabled="busy || !data?.localValid || (!link.exports.length && !link.destination)">
            {{ t(link.state === 'quarantined' ? 'federation.resume' : link.state === 'active' ? 'common.save' : 'federation.activate') }}
          </button>
          <button v-if="link.state === 'active'" type="button" class="btn btn-secondary" :disabled="busy" @click="update('pause', link)">
            {{ t('federation.pause') }}
          </button>
          <button v-if="link.generation" type="button" class="btn danger" :disabled="busy" @click="update('revoke', link)">
            {{ t('federation.revoke') }}
          </button>
        </div>
      </div>
    </form>
    <button v-if="data?.invitations.length || data?.links.some(l => l.generation && l.state !== 'revoked')" class="btn danger" :disabled="busy" @click="update('leave')">
      <Icon name="ph:plugs" />{{ t('federation.leave') }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { formatSize } from '~/utils/format';
import PeerScopes from '~/components/admin/PeerScopes.vue';
import FederationCapacity from '~/components/admin/FederationCapacity.vue';
import FederationPreview from '~/components/admin/FederationPreview.vue';
import { useNotificationStore } from '~/stores/notifications';

const { t, locale } = useI18n();
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  timeZone: 'UTC', timeZoneName: 'short',
}));
const formatTime = (iso: string) => timeFormat.value.format(new Date(iso));
function failureLabel(kind: string | null) {
  if (kind === 'overload') return 'capacity.busy';
  if (kind === 'invalid') return 'federation.invalidBatch';
  if (kind === 'canary') return 'federation.canaryFailed';
  return 'federation.failed';
}
const notices = useNotificationStore();
const { data, error, refresh } = await useFetch('/api/admin/federation', { deep: true });
type Link = NonNullable<typeof data.value>['links'][number];
const activeCount=computed(()=>data.value?.links.filter(link=>link.host && link.state==='active').length ?? 0);
const incidents=computed(()=>data.value?.links.filter(link=>link.state!=='revoked' && (link.failed || !link.host || link.state==='quarantined')) ?? []);
const reachable=(link:Link)=>data.value?.localValid && link.host && link.state==='active' && link.verified && !link.failed;
const status = computed(() => {
  if (data.value?.disabled) return 'blocked';
  const links = data.value?.links ?? [];
  if (links.some(link => link.state === 'quarantined')) return 'quarantined';
  if (links.some(link => link.host && link.state === 'active')) return 'enabled';
  if (links.some(link => link.state === 'paused')) return 'paused';
  return 'independent';
});
const scene = computed(() => status.value === 'quarantined' ? 'canary'
  : status.value === 'enabled' ? 'union' : 'independent');
const capacityOpen=ref(false),scopesOpen=ref(false);
const guide = ref<{dismiss:()=>void} | null>(null);
const busy = ref(false);
const from = ref('');
const to = ref('');
const address = ref('');
const codes = reactive<Record<string, string>>({});
const prints = reactive<Record<string, string>>({});
onMounted(() => { from.value = window.location.hostname; });

function selectCode(event: Event) {
  if (event.target instanceof HTMLInputElement) event.target.select();
}

async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    notices.success(t('common.copied'));
  } catch { notices.error(t('common.error')); }
}

type Pairing =
  | { action: 'invite'; from: string; to: string; address: string }
  | { action: 'pair'; id: string; code?: string; fingerprint?: string }
  | { action: 'cancel'; id: string };

async function pair(body: Pairing) {
  if (busy.value) return;
  busy.value = true;
  try {
    await $fetch('/api/admin/federation/pairing', { method: 'POST', body });
    if (body.action === 'invite') {
      to.value = '';
      address.value = '';
    } else {
      delete codes[body.id];
      delete prints[body.id];
    }
    await refresh();
    notices.success(t('common.saved'));
  } catch {
    notices.error(t('federation.pairError'));
  } finally { busy.value = false; }
}

async function update(action: 'activate' | 'resume' | 'pause' | 'revoke' | 'leave', link?: Link) {
  if (busy.value) return;
  const message = action === 'resume' ? 'resumeConfirm' : action === 'activate' ? 'confirm' : action === 'pause' ? 'pause' : 'confirmLeave';
  const last = action === 'revoke' && !data.value?.links.some(l => l.id !== link?.id && l.generation && l.state !== 'revoked');
  const extra = (action === 'leave' || last) && data.value?.invitations.length ? ' ' + t('federation.cancelAll') : '';
  const losing = action === 'leave' ? data.value?.hiddenOnExit :
    action === 'revoke' || (action !== 'pause' && link?.receiving && !link.destination) ? link?.hiddenOnStop : 0;
  const impact = losing ? '\n' + t('federation.hidden', { n: losing.toLocaleString(locale.value) }) : '';
  if (!window.confirm(t('federation.' + message) + (link?.host ? ' (' + link.host + ')' : '') + extra + impact)) return;
  busy.value = true;
  try {
    const body = link ? { action, id: link.id, generation: link.generation,
      exports: link.exports, destination: link.destination } : { action };
    await $fetch('/api/admin/federation', { method: 'POST', body });
    await refresh();
    notices.success(t('common.saved'));
  } catch {
    notices.error(t(action === 'resume' ? 'federation.canaryAlert' : 'common.error'));
    await refresh();
  } finally { busy.value = false; }
}
</script>

<style scoped>
.federation { display:grid; gap:18px; max-width:980px; container-type:inline-size; }
.summary {
  position:relative; isolation:isolate; display:grid; align-items:center;
  min-height:30cqw; padding:24px 3.5cqw; overflow:hidden;
  color:#fff; background:#051224; border-radius:var(--room-radius);
}
.seascape, .seascape::after { position:absolute; inset:0; }
.seascape { z-index:-1; pointer-events:none; }
.seascape img { width:100%; height:100%; object-fit:cover; object-position:70% 48%; }
.seascape::after {
  content:"";
  background:linear-gradient(90deg, #020c1dbd, #020c1d9e 37%, transparent 58%);
}
.summary:dir(rtl) .seascape { transform:scaleX(-1); }
.summary-copy { width:45%; }
.summary h2 { font:600 clamp(24px, 3.25cqw, 32px)/1.15 var(--display); text-wrap:balance; }
.summary[data-scene="canary"] h2 { color:#ffda8d; }
.summary p { color:#e4edf5; line-height:1.55; margin:12px 0 18px; text-wrap:pretty; }
.summary .btn { color:#fff; border:1px solid #ffffff63; background:#06193280; }
.summary .btn:hover { background:#ffffff26; }
.summary .btn:focus-visible { outline:2px solid #fff; outline-offset:3px; }
.beams { display:grid; gap:8px; grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr)); }
.beams a { display:flex; align-items:center; gap:8px; padding:14px; border-radius:12px; background:#0b2238; color:#d5e0eb; font-size:14px; }
.beams a:hover bdi { text-decoration:underline; }
.beams small { display:block; opacity:.9; }
.beams .iconify { font-size:24px; flex:none; }
.beams i { height:1px; border-top:1px dashed; flex:1; min-width:20px; }
.beams .connected { color:#91efdf; }
.connected i { border:0; background:currentColor; box-shadow:0 0 8px 1px; }
#incidents,.beams,nav .btn { overflow-wrap:anywhere; white-space:normal; height:auto; }
:target { scroll-margin-block-start:90px; }
.setup { padding:18px var(--inset); min-width:0; }
.invite { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr)); gap:14px; align-items:end; }
.invite label { display:grid; gap:7px; font-size:14px; min-width:0; }
.invite .input, .copy .input { min-width:0; width:100%; }
.copy { display:flex; gap:10px; }
.copy .input, bdi { font-family:monospace; }
bdi { color:var(--tone); font-weight:600; }
small { color:rgb(var(--ink-2)); font-size:13px; font-weight:400; }
.pairing h3 { overflow-wrap:anywhere; font-weight:600; }
.pairing p { color:rgb(var(--ink-2)); }
.federation > * { min-width:0; }
.setup summary, legend, .block { font-weight:600; }
.setup summary { cursor:pointer; }
.setup p { margin:12px 0; line-height:1.6; }
.setup code { display:block; font-size:13px; overflow-wrap:anywhere; color:var(--tone); }
.state, .report { font-size:13px; color:rgb(var(--ink-2)); }
.live { color:var(--tone); }
.card-header h3 { overflow-wrap:anywhere; }
.choices, .report, .actions { display:flex; flex-wrap:wrap; gap:10px 20px; margin-top:12px; }
.choices { margin-bottom:22px; max-height:190px; overflow:auto; }
.choices label { display:flex; align-items:center; gap:7px; }
select { width:100%; max-width:440px; font-weight:400; }
.report { margin:20px 0 12px; }
.retry { display:grid; gap:4px; margin-block:12px; padding-inline-start:12px; border-inline-start:3px solid var(--tone); font-size:13px; overflow-wrap:anywhere; }
.retry span { color:rgb(var(--ink-2)); }
.actions { border-top:1px solid rgb(var(--line)); padding-top:16px; }
.danger, [role=alert] { color:rgb(var(--danger)); }
.danger { justify-self:start; }
@container (max-width:740px) {
  .summary { padding:46cqw 20px 20px; }
  .summary-copy { width:100%; }
  .seascape { height:54cqw; }
  .seascape img { object-position:right center; }
  .seascape::after { background:linear-gradient(transparent 55%, #051224 100%); }
  .summary p { margin:9px 0 14px; }
  .card-header { flex-wrap:wrap; }
  .actions .btn, .invite .btn { white-space:normal; height:auto; }
}
</style>
