<template>
  <dl class="metrics">
    <div v-for="item in metrics" :key="item.key" class="card metric" :style="{ '--accent': 'var(--' + item.color + ')' }">
      <dt><span><Icon :name="item.icon" /></span>{{ t(item.label) }}</dt>
      <dd>
        {{ item.value == null ? '—' : n(item.value) }}
        <svg v-if="item.path" viewBox="0 0 100 40" aria-hidden="true" preserveAspectRatio="none">
          <defs>
            <linearGradient :id="item.key" x1="0" x2="0" y1="0" y2="1">
              <stop stop-color="currentColor" stop-opacity=".26" />
              <stop offset="1" stop-color="currentColor" stop-opacity="0" />
            </linearGradient>
          </defs>
          <path :d="item.path + ' L97,40 L3,40 Z'" :fill="'url(#' + item.key + ')'" />
          <path :d="item.path" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
          <circle cx="97" :cy="item.last" r="2.7" fill="currentColor" />
        </svg>
      </dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { dashboardMetrics, type HistoryPoint } from '~/utils/adminStats';
const { t, n } = useI18n();
const props = defineProps<{
  totals: Record<(typeof dashboardMetrics)[number]['key'], number | undefined>;
  history: HistoryPoint[];
}>();

const metrics = computed(() => dashboardMetrics.map(item => {
  const values = props.history.slice(-24).map(point => point[item.key]);
  const max = Math.max(...values, 1);
  const y = values.map(value => 33 - value / max * 28);
  const path = y.length < 2 ? '' : 'M' + y.map((v, i) => [3 + 94 * i / (y.length - 1), v].join(',')).join(' L');
  return { ...item, value: props.totals[item.key], path, last: y.at(-1) };
}));
</script>

<style scoped>
.metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:var(--gap) }
.metric { padding:17px 20px 19px }
dt,dd { display:flex; align-items:center; gap:11px }
dt { color:rgb(var(--ink-2)); font-size:14px; font-weight:500; line-height:1.3 }
dt > span { display:grid; place-items:center; flex:none; height:34px; width:34px; border-radius:10px; background:color-mix(in srgb,var(--accent) 12%,transparent); font-size:21px; color:var(--accent) }
dd { justify-content:space-between; margin-top:10px; font:700 clamp(26px,2.4vw,36px)/1.1 var(--display); letter-spacing:-.04em; font-variant-numeric:tabular-nums }
svg { min-width:0; width:44%; max-width:110px; height:38px; color:var(--accent) }
@media(max-width:820px) { .metrics { grid-template-columns:repeat(2,minmax(0,1fr)) } }
@media(max-width:550px) {
  .metric { padding:12px }
  dt { gap:7px; font-size:13px }
  dt > span { width:27px; height:27px; font-size:17px; border-radius:7px }
  svg { height:26px }
}
</style>
