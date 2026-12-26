<template>
  <div ref="root" class="site-stats" @keydown.esc="close" @focusout="leave">
    <button ref="trigger" class="activity" type="button" :aria-expanded="expanded"
      :aria-label="summary" :title="t('dashboard.site.title')" @click="expanded = !expanded">
      <Icon class="compact-icon" name="ph:chart-bar-bold" aria-hidden="true" />
      <template v-if="site">
        <span class="spark" aria-hidden="true" dir="ltr">
          <i v-for="(n, i) in hours" :key="i" :style="bar(n)" />
        </span>
        <span class="metric recent"><strong>{{ short(added) }}</strong>{{ t('dashboard.site.recent') }}</span>
        <span class="metric total"><Icon name="ph:stack" /><strong>{{ short(site.torrents) }}</strong>{{ t('nav.torrents') }}</span>
        <span class="metric members"><Icon name="ph:users-three" /><strong>{{ short(site.members) }}</strong>{{ t('dashboard.site.members') }}</span>
      </template>
      <span v-else class="metric">{{ t(error ? 'dashboard.site.unavailable' : 'common.loading') }}</span>
      <Icon class="caret" name="ph:caret-down-bold" aria-hidden="true" />
    </button>

    <section v-if="expanded" ref="panel" class="activity-panel" :style="{ maxHeight: panelMaxHeight }"
      :aria-label="t('dashboard.site.title')">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-base font-semibold">{{ t('dashboard.site.title') }}</h2>
        <button type="button" class="btn btn-ghost p-2" :aria-label="t('common.close')" @click="close">
          <Icon name="ph:x-bold" />
        </button>
      </div>
      <template v-if="site">
        <div class="plot">
          <div class="flex flex-wrap items-baseline justify-between gap-1">
            <span><strong>{{ count(added) }}</strong> {{ t('dashboard.site.recent') }}</span>
            <bdi v-if="selected !== null" class="num">{{ hourSummary }}</bdi>
          </div>
          <div class="histogram" dir="ltr" tabindex="0" role="slider" :aria-label="t('dashboard.site.recent')"
            aria-valuemin="0" aria-valuemax="23" :aria-valuenow="selected ?? 23" :aria-valuetext="hourSummary"
            @focus="selected ??= 23" @blur="selected = null"
            @keydown.left.prevent="previousHour" @keydown.down.prevent="previousHour"
            @keydown.right.prevent="nextHour" @keydown.up.prevent="nextHour"
            @keydown.home.prevent="selected = 0" @keydown.end.prevent="selected = 23"
            @pointerleave="clearHover">
            <span v-for="(n, i) in hours" :key="i" aria-hidden="true" @pointerenter="selected = i" @click="selected = i" :class="{ current: selected === i }">
              <i :style="bar(n)" />
            </span>
          </div>
          <div class="flex justify-between text-2xs num" dir="ltr">
            <span v-for="i in [0, 6, 12, 18, 24]" :key="i">{{ hour(i) }}</span>
          </div>
        </div>
        <dl>
          <div v-for="row in details" :key="row.label">
            <dt><Icon :name="row.icon" aria-hidden="true" />{{ row.label }}</dt>
            <dd>{{ row.value }}</dd>
          </div>
        </dl>
        <p v-if="site.activePeers == null" class="flex items-center gap-2 text-xs text-text-secondary my-2">
          <Icon name="ph:info" />{{ t('dashboard.site.noSwarm') }}
        </p>
        <NuxtLink class="latest" to="/torrents?maxAge=1" @click="expanded = false">
          {{ t('dashboard.site.viewRecent') }}<Icon name="ph:arrow-right-bold" class="rtl:scale-x-[-1]" />
        </NuxtLink>
      </template>
      <button v-else type="button" class="btn btn-secondary w-full mt-2" :disabled="pending" @click="refresh()">
        {{ t(pending ? 'common.loading' : 'common.refresh') }}
      </button>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onClickOutside } from '@vueuse/core';
import type { PublicStats } from '~~/server/utils/publicStats';

const { t, locale } = useI18n();
const route = useRoute();
const root = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const panel = ref<HTMLElement | null>(null);
const panelMaxHeight = useViewportPanelHeight(panel);
const expanded = ref(false);
const selected = ref<number | null>(null);
const { data: site, error, pending, refresh } = useSharedFetch<PublicStats>('/api/stats/public', { lazy: true });

const hours = computed(() => site.value?.hourly ?? []);
const added = computed(() => hours.value.reduce((sum, n) => sum + n, 0));
const peak = computed(() => Math.max(1, ...hours.value));
const count = (n: number) => n.toLocaleString(locale.value);
const short = (n: number) => n >= 10000 ? n.toLocaleString(locale.value, { notation: 'compact' }) : count(n);
const bar = (n: number) => ({ height: (100 * n / peak.value) + '%', opacity: n ? 1 : .22 });
const clock = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
const hour = (i: number) => clock.value.format(Date.parse(site.value!.updatedAt) - (24 - i) * 3_600_000);
const hourSummary = computed(() => {
  const i = selected.value ?? 23;
  return hour(i) + ' – ' + hour(i + 1) + ' · ' + count(hours.value[i]);
});
function previousHour() { selected.value = Math.max(0, (selected.value ?? 23) - 1); }
function nextHour() { selected.value = Math.min(23, (selected.value ?? 23) + 1); }
function clearHover(event: PointerEvent) {
  if (event.pointerType === 'mouse' && document.activeElement !== event.currentTarget) selected.value = null;
}
const summary = computed(() => site.value
  ? [t('dashboard.site.title'), count(added.value) + ' ' + t('dashboard.site.recent'),
      count(site.value.torrents) + ' ' + t('nav.torrents'), count(site.value.members) + ' ' + t('dashboard.site.members')].join(' · ')
  : t('dashboard.site.title'));
const details = computed(() => {
  const data = site.value;
  if (!data) return [];
  const rows = [
    { label: t('nav.torrents'), value: count(data.torrents), icon: 'ph:stack' },
    { label: t('dashboard.site.members'), value: count(data.members), icon: 'ph:users-three' },
    { label: t('dashboard.site.shared'), value: formatSize(data.shared), icon: 'ph:hard-drives' },
  ];
  if (data.activePeers != null && data.seededTorrents != null) {
    rows.push(
      { label: t('dashboard.site.activePeers'), value: count(data.activePeers), icon: 'ph:pulse' },
      { label: t('dashboard.site.seededTorrents'), value: count(data.seededTorrents), icon: 'ph:broadcast' },
    );
  }
  return rows;
});

function close() {
  expanded.value = false;
  trigger.value?.focus();
}
function leave(event: FocusEvent) {
  if (event.relatedTarget && !root.value?.contains(event.relatedTarget as Node)) expanded.value = false;
}
onClickOutside(root, () => { expanded.value = false; });
watch(() => route.fullPath, () => { expanded.value = false; });
watch(expanded, () => { selected.value = null; });

let timer: ReturnType<typeof setInterval>;
onMounted(() => {
  timer = setInterval(() => {
    if (!document.hidden && !pending.value) refresh();
  }, 300_000);
});
onUnmounted(() => clearInterval(timer));
</script>

<style scoped>
.site-stats { flex:1; min-width:36px; container-type:inline-size; display:flex; justify-content:center }
.activity {
  display:flex; align-items:center; justify-content:center; gap:12px; height:36px; max-width:100%;
  padding:0 12px; border-radius:12px; border:1px solid rgb(var(--ink)/.09);
  background:linear-gradient(100deg,rgb(var(--seed)/.09),rgb(var(--ink)/.03) 50%);
  color:rgb(var(--ink-2)); transition:border-color .18s,background-color .18s;
}
.activity:hover,.activity[aria-expanded=true] { border-color:rgb(var(--ink)/.24); background-color:rgb(var(--ink)/.04) }
.caret { font-size:12px; flex:none }
.activity[aria-expanded=true] .caret { transform:rotate(180deg) }
.metric { display:flex; align-items:center; gap:6px; white-space:nowrap; font-size:12px; line-height:1 }
.metric:is(:lang(en),:lang(fr),:lang(es),:lang(it)), .plot span:lang(fr) { text-transform:lowercase }
.metric strong { text-transform:none }
.metric + .metric { padding-inline-start:14px; border-inline-start:1px solid rgb(var(--ink)/.14) }
.metric .iconify,dt .iconify { color:rgb(var(--free)); font-size:17px }
strong,dd { font-weight:650; color:rgb(var(--ink)); font-size:14px; font-variant-numeric:tabular-nums }
.recent strong,.plot strong { color:color-mix(in srgb,rgb(var(--seed)) 74%,rgb(var(--ink))) }
.spark { display:flex; gap:1px; align-items:end; height:18px }
.spark i { width:2px }
.spark i,.histogram i { display:block; min-height:2px; background:rgb(var(--seed)); border-radius:3px }
.compact-icon { display:none }
.activity-panel {
  position:absolute; top:calc(100% + 8px); inset-inline:0; margin-inline:auto; z-index:2; transition-property:none;
  width:min(390px,100% - 16px); max-height:calc(100dvh - 94px); overflow:auto;
  padding:14px 18px 18px; border-radius:18px; background:rgb(var(--surface));
  border:1px solid rgb(var(--ink)/.14); box-shadow:0 16px 48px rgb(0 0 0 / .24);
}
.plot { margin:10px 0; padding:12px; border-radius:12px; color:rgb(var(--ink-2)); font-size:12px; background:rgb(var(--seed)/.065) }
.plot strong { font-size:20px; margin-inline-end:4px }
.histogram { cursor:crosshair; display:flex; height:62px; margin:10px 0 5px }
.histogram > span { display:flex; flex:1; align-items:end; padding:0 2px; border-radius:4px }
.histogram i { width:100%; background:linear-gradient(rgb(var(--seed)),rgb(var(--seed)/.48)) }
.histogram .current { background:rgb(var(--ink)/.1) }
.histogram .current i { background:rgb(var(--ink)) }
dl > div,dt,.latest { display:flex; align-items:center; justify-content:space-between; gap:9px }
dl > div { padding:5px 0; font-size:13px; color:rgb(var(--ink-2)) }
.latest { margin-top:14px; padding:10px 12px; font-size:13px; font-weight:600; color:var(--site-tone,rgb(var(--free))); background:rgb(var(--free)/.1); border-radius:10px }
.latest:hover { background:rgb(var(--free)/.18) }
@media(min-width:1200px) { .site-stats { position:relative; align-self:stretch; align-items:center } .activity-panel { width:390px; inset-inline:auto } }
@container (width >= 680px) {
  .activity { gap:16px; padding:0 16px; border-radius:18px }
  .metric { font-size:13px; gap:8px }
  .metric + .metric { padding-inline-start:18px }
  .metric strong { font-size:15px }
}
@container (width < 570px) { .members { display:none } }
@container (width < 430px) { .total { display:none } }
@container (width < 290px) { .spark { display:none } }
@container (width < 205px) {
  .activity { width:36px; padding:0; color:rgb(var(--free)) }
  .metric,.caret { display:none }
  .compact-icon { display:block; font-size:18px }
}
@media(prefers-reduced-motion:no-preference) {
  .activity-panel { animation:reveal .16s ease-out }
  @keyframes reveal { from { opacity:0; transform:translateY(-5px) } }
}
</style>
