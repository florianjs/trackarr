<template>
  <div class="overview">
    <div class="top">
      <svg viewBox="0 0 640 100" preserveAspectRatio="xMidYMid slice" class="network" aria-hidden="true">
        <defs>
          <pattern id="grid" width="15" height="15" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".9" fill="currentColor" opacity=".42" /></pattern>
        </defs>
        <rect width="640" height="100" fill="url(#grid)" />
        <g fill="none" stroke="currentColor" opacity=".42">
          <path d="M0 94 93 60 162 89 255 32 315 59 374 10 467 64 555 33 640 62M93 60 185 19 255 32 286 106M162 89 315 59 385 87 467 64 506 3M315 59 467 64M374 10 385 87 487 123M185 19 162 89M255 32 374 10" />
        </g>
        <g fill="currentColor">
          <circle v-for="[x,y] in [[93,60],[162,89],[185,19],[255,32],[315,59],[374,10],[385,87],[467,64],[555,33]]" :key="x" :cx="x" :cy="y" r="3" />
          <circle cx="315" cy="59" r="11" opacity=".19" /><circle cx="255" cy="32" r="8" opacity=".24" />
        </g>
      </svg>
      <h1>{{ t('admin.nav.dashboard.label') }}</h1>
      <a href="#tracker" class="health" :class="{ up: tracker, unknown: service.error.value }">
        <i />{{ t('admin.trackerHealth.title') }}
        {{ t(service.error.value ? 'common.unknown' : tracker ? 'admin.trackerHealth.running' : 'admin.stats.offline') }}
      </a>
      <button class="btn btn-secondary" :disabled="refreshing" :aria-label="t('common.refresh')" @click="refresh">
        <Icon name="ph:arrows-clockwise" :class="{ 'animate-spin': refreshing }" />
        <span>{{ t('common.refresh') }}</span>
      </button>
    </div>

    <p v-if="failed" role="alert" class="text-error">{{ t('admin.layout.failed') }}</p>
    <NuxtLink v-if="overview?.protection" to="/admin/coverage" role="alert" class="card flex gap-2 items-center p-4">
      <Icon name="ph:warning-circle-duotone" class="text-xl" />
      <span class="underline">{{ t('protection.attention') }}</span>
    </NuxtLink>
    <FeatureHint v-slot="{ dismiss }" feature="federation">
      <NuxtLink to="/admin/federation" class="font-semibold text-text-primary underline underline-offset-2" @click="dismiss">
        {{ t('federation.label') }}
      </NuxtLink>
    </FeatureHint>
    <AdminStats :totals="totals" :history="history.data.value ?? []" />

    <div class="panels">
      <ClientOnly>
        <AdminCharts :history="history.data.value ?? []" />
        <template #fallback><div class="card min-h-[330px]" /></template>
      </ClientOnly>

      <section class="card side">
        <h2 class="panel-title">{{ t('admin.layout.review') }}</h2>
        <NuxtLink v-for="row in queue" :key="row.to" :to="row.to" class="task">
          <span class="symbol" :style="{ '--accent': 'var(--' + row.color + ')' }"><Icon :name="row.icon" /></span>
          <span class="flex-1">{{ t(row.label) }}</span>
          <strong :class="{ attention: row.count }">{{ row.count == null ? '—' : n(row.count) }}</strong>
          <Icon name="ph:caret-right" class="arrow" />
        </NuxtLink>
      </section>

      <section class="card recent">
        <div class="flex items-center justify-between gap-2">
          <h2 class="panel-title">{{ t('dashboard.latest') }}</h2>
          <NuxtLink to="/torrents" class="see-all">{{ t('dashboard.seeAll') }}<Icon name="ph:arrow-right" class="rtl:-scale-x-100" /></NuxtLink>
        </div>
        <NuxtLink v-for="row in overview?.recent" :key="row.infoHash" :to="'/torrents/' + row.infoHash"
          class="release" :title="row.name">
          <span class="art">
            <Icon :name="categoryIcon(row.category?.name)" />
            <img v-if="thumbnail(row)" :src="thumbnail(row)" loading="lazy" alt="" @error="hideBroken" />
          </span>
          <span class="min-w-0 flex-1">
            <bdi class="block truncate font-medium">{{ row.name }}</bdi>
            <span class="flex gap-2 text-xs text-text-secondary">
              <span v-if="!row.isApproved" class="text-leech">{{ t('torrents.table.pending') }}</span>
              <span v-if="row.category" class="truncate">{{ row.category.name }}</span>
              <span class="shrink-0">{{ formatSize(row.size) }}</span>
            </span>
          </span>
          <time class="hidden sm:block text-xs text-text-secondary" :datetime="row.createdAt" data-allow-mismatch="text">{{ formatAge(row.createdAt) }}</time>
          <Icon name="ph:caret-right" class="arrow" />
        </NuxtLink>
        <p v-if="!overview?.recent.length" class="my-auto py-8 text-text-secondary text-center">{{ t('torrents.table.empty') }}</p>
      </section>

      <section class="card side">
        <h2 class="panel-title">{{ t('admin.layout.shortcuts') }}</h2>
        <NuxtLink v-for="row in shortcuts" :key="row.to" :to="row.to" class="task">
          <Icon :name="row.icon" class="text-xl text-text-secondary" />
          <span class="flex-1">{{ t(row.label) }}</span>
          <Icon name="ph:arrow-up-right" class="arrow" />
        </NuxtLink>
      </section>
    </div>

    <div id="tracker" class="scroll-mt-24">
      <AdminTrackerHealth :status="tracker" />
    </div>
    <div class="grid sm:grid-cols-2 gap-5">
      <AdminProtocols :protocols="protocols" />
      <AdminEndpoints />
    </div>
    <AdminProjectBanners />
  </div>
</template>

<script setup lang="ts">
import { categoryIcon, thumbnail } from '~/utils/catalog';
import type { HistoryPoint } from '~/utils/adminStats';

const { t, n } = useI18n();
const [stats, summary, history, service] = await Promise.all([
  useFetch('/api/admin/stats'),
  useFetch('/api/admin/overview'),
  useFetch<HistoryPoint[]>('/api/admin/stats/history', { query: { days: 30 } }),
  useFetch('/api/admin/tracker/status'),
]);
const overview = summary.data;
const tracker = computed(() => service.data.value?.data ?? null);
const protocols = computed(() => ({ ...stats.data.value?.protocols, http: !!tracker.value }));
const totals = computed(() => ({
  usersCount: overview.value?.users,
  torrentsCount: stats.data.value?.live.torrents,
  peersCount: stats.data.value?.cached.peers,
  seedersCount: stats.data.value?.cached.seeders,
}));
const requests = [stats, summary, history, service];
const failed = computed(() => requests.some(request => request.error.value));
const refreshing = ref(false);
async function refresh() {
  refreshing.value = true;
  try {
    await Promise.all(requests.map(request => request.refresh()));
  } finally {
    refreshing.value = false;
  }
}
let timer: ReturnType<typeof setInterval>;
onMounted(() => {
  timer = setInterval(() => { if (!document.hidden) void service.refresh(); }, 30_000);
});
onBeforeUnmount(() => clearInterval(timer));

const queue = computed(() => [
  { to: '/mod/pending', icon: 'ph:hourglass-medium-duotone', color: 'gold', label: 'admin.pending.title', count: overview.value?.queue.pending },
  { to: '/admin/reports', icon: 'ph:flag-duotone', color: 'purple', label: 'admin.reports.title', count: overview.value?.queue.reports },
  { to: '/admin/security?section=alerts', icon: 'ph:shield-warning-duotone', color: 'blue', label: 'admin.securityAlerts.title', count: overview.value?.queue.alerts },
  { to: '/admin/hnr', icon: 'ph:lightning-duotone', color: 'teal', label: 'admin.nav.hnr.label', count: overview.value?.queue.hnr },
]);
const shortcuts = [
  { to: '/admin/invites', label: 'admin.invites.generateTitle', icon: 'ph:envelope-simple' },
  { to: '/admin/settings?section=announcements', label: 'admin.announcements.title', icon: 'ph:megaphone' },
  { to: '/admin/settings?section=freeleech', label: 'freeleech.admin.title', icon: 'ph:gift' },
  { to: '/admin/branding', label: 'appearance.tabs.home', icon: 'ph:house' },
  { to: '/admin/security?section=audit', label: 'safeguards.admin.audit.title', icon: 'ph:list-magnifying-glass' },
];
function hideBroken(event: Event) {
  (event.target as HTMLImageElement).hidden = true;
}
</script>

<style scoped>
.overview { --gap:clamp(14px,1.5vw,24px); display:grid; grid-template-columns:minmax(0,1fr); gap:var(--gap) }
.top,.health,.task,.release,.see-all { display:flex; align-items:center }
.top { position:relative; isolation:isolate; overflow:hidden; gap:16px; flex-wrap:wrap; border-radius:14px; padding:24px var(--inset); background:linear-gradient(100deg,rgb(var(--surface)) 16%,rgb(var(--free)/.1)),rgb(var(--surface)); border:1px solid rgb(var(--free)/.19) }
.network { pointer-events:none; position:absolute; inset-block:0; inset-inline-end:0; width:62%; height:100%; color:var(--site-tone); z-index:-1; mask-image:linear-gradient(90deg,transparent 1%,black 42%,transparent 99%) }
:dir(rtl) .network { transform:scaleX(-1) }
.top .btn { background:rgb(var(--surface)) }
.health { gap:7px; color:light-dark(#b6363c,#ff898d); border-radius:20px; font-size:12px; font-weight:500; line-height:1.4; padding:6px 11px; background:color-mix(in srgb,currentColor 10%,transparent) }
.health:hover { text-decoration:underline }
.health.up { color:rgb(var(--seed)) }
.health.unknown { color:rgb(var(--ink-2)) }
.health i { width:7px; height:7px; background:currentColor; border-radius:50% }
.top .btn { margin-inline-start:auto; gap:9px; padding:9px 14px }
.top .btn .iconify { font-size:17px }
.panels { display:grid; grid-template-columns:minmax(0,1.9fr) minmax(310px,1fr); gap:var(--gap) }
.side,.recent { display:flex; flex-direction:column; padding:22px var(--inset) 9px }
.side h2,.recent > div { margin-bottom:12px }
.task,.release { gap:13px; flex:1; font-weight:500; line-height:1.45; padding-block:12px; transition:color .15s }
.task+.task,.release+.release { border-top:1px solid rgb(var(--line)/.75) }
.task:hover,.release:hover,.task:hover .arrow,.release:hover .arrow { color:var(--purple) }
.task strong { color:rgb(var(--ink-2)); background:rgb(var(--raised)); min-width:28px; padding:3px 7px; text-align:center; font-size:13px; font-weight:600; border-radius:8px }
.task strong.attention { color:var(--gold); background:color-mix(in srgb,currentColor 13%,transparent) }
.symbol { display:grid; place-items:center; width:36px; height:36px; border-radius:10px; font-size:20px; color:var(--accent); background:color-mix(in srgb,currentColor 11%,transparent) }
.arrow { color:rgb(var(--ink-3)); font-size:15px }
:dir(rtl) .arrow { transform:scaleX(-1) }
.see-all { gap:7px; font-size:13px; color:var(--purple); font-weight:500 }
.see-all:hover { text-decoration:underline }
.release { font-weight:400; min-height:68px }
.release bdi { margin-bottom:3px }
.art { width:76px; height:44px; position:relative; border-radius:7px; display:grid; place-items:center; font-size:22px; background:var(--wash); color:var(--purple); overflow:hidden }
.art img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover }
@media(max-width:900px),(min-width:1024px) and (max-width:1120px) { .panels { grid-template-columns:minmax(0,1fr) } }
@media(max-width:640px) {
  .overview { --gap:12px }
  .network { width:48%; opacity:.46 }
  .top { padding:15px; gap:9px; display:grid; grid-template-columns:1fr auto }
  .top .btn { grid-row:1; grid-column:2; padding:9px }
  .top .btn span:not(.iconify) { display:none }
  .health { justify-self:start }
  .task,.release { gap:10px }
  .side,.recent { padding-top:16px }
  .art { width:55px; height:38px }
}
</style>
