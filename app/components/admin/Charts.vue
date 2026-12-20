<template>
  <section class="card chart" ref="root">
    <div class="chart-toolbar">
      <label class="picker panel-title">
        <span>{{ t(display.title) }}</span><Icon name="ph:caret-down-bold" />
        <select v-model="mode" :aria-label="t('admin.layout.activity')">
          <option v-for="item in modes" :key="item.title" :value="item.id">{{ t(item.title) }}</option>
        </select>
      </label>
      <div class="ranges">
        <button v-for="range in ranges" :key="range.id" :aria-pressed="range.hours === hours"
          @click="hours = range.hours">{{ t('admin.charts.' + range.id) }}</button>
      </div>
    </div>
    <div class="legend">
      <span v-for="metric in display.series" :key="metric.key">
        <i :style="{ background: 'var(--' + metric.color + ')' }" />{{ t(metric.label) }}
      </span>
    </div>
    <div v-if="points.length && colors" class="plot">
      <Line :data="data" :options="options" :aria-label="t(display.title)" />
    </div>
    <div v-else class="plot grid place-content-center text-center text-text-secondary">
      <Icon name="ph:chart-line" class="text-3xl mx-auto mb-2" />
      {{ t('admin.dashboard.noHistory') }}
      <p class="text-sm">{{ t('admin.dashboard.noHistoryHint') }}</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Line } from 'vue-chartjs';
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Filler, type ScriptableContext } from 'chart.js';
import { dashboardMetrics, type HistoryPoint } from '~/utils/adminStats';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Filler);

const { t, locale } = useI18n();
const props = defineProps<{ history: HistoryPoint[] }>();
const ranges = [
  { id: 'hour', hours: 1 }, { id: 'day', hours: 24 },
  { id: 'week', hours: 168 }, { id: 'month', hours: 720 },
];
const hours = ref(24);
const modes = [
  { id: 'growth', title: 'admin.layout.activity', series: dashboardMetrics.slice(0, 2) },
  { id: 'swarm', title: 'admin.charts.peersSeeders', series: dashboardMetrics.slice(2) },
  { id: 'storage', title: 'admin.layout.storage', series: [
    { key: 'redisMemoryUsage', label: 'admin.charts.redisMemory', color: 'purple' },
    { key: 'dbSize', label: 'admin.charts.dbSize', color: 'blue' },
  ] as const },
];
const mode = ref('growth');
const display = computed(() => modes.find(item => item.id === mode.value)!);
const points = computed(() => {
  const since = Date.now() - hours.value * 3600000;
  return props.history.filter(point => Date.parse(point.createdAt) >= since);
});

// Read resolved colors so the canvas follows both explicit and system themes.
const root = ref<HTMLElement>();
const colors = ref<Record<string, string>>();
const { preference } = useTheme();
function readColors() {
  if (!root.value) return;
  const style = getComputedStyle(root.value);
  const probe = document.createElement('span');
  root.value.append(probe);
  const palette: Record<string, string> = {};
  for (const name of ['purple', 'teal', 'blue', 'gold']) {
    probe.style.color = 'var(--' + name + ')';
    palette[name] = getComputedStyle(probe).color;
  }
  probe.remove();
  colors.value = { ...palette, line: 'rgb(' + style.getPropertyValue('--line') + ')', ink: 'rgb(' + style.getPropertyValue('--ink-2') + ')' };
}
let media: MediaQueryList;
onMounted(() => {
  readColors();
  media = window.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', readColors);
});
onBeforeUnmount(() => media?.removeEventListener('change', readColors));
watch(preference, () => nextTick(readColors));

const data = computed(() => {
  const date = new Intl.DateTimeFormat(locale.value, hours.value <= 24
    ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: '2-digit' });
  return {
    labels: points.value.map(p => date.format(new Date(p.createdAt))),
    datasets: display.value.series.map(metric => {
      const color = colors.value?.[metric.color] ?? 'transparent';
      return {
        label: t(metric.label),
        data: points.value.map(p => mode.value === 'storage' ? +(p[metric.key] / 1048576).toFixed(2) : p[metric.key]),
        borderColor: color,
        backgroundColor: ({ chart }: ScriptableContext<'line'>) => {
          if (!chart.chartArea) return 'transparent';
          const fill = chart.ctx.createLinearGradient(0, chart.chartArea.top, 0, chart.chartArea.bottom);
          fill.addColorStop(0, color.replace('rgb(', 'rgba(').replace(')', ', .28)'));
          fill.addColorStop(1, 'transparent');
          return fill;
        },
        fill: true,
        cubicInterpolationMode: 'monotone' as const,
        borderWidth: 2.5,
        pointRadius: points.value.length > 30 ? 0 : 3.5,
        pointHoverRadius: 5,
        pointBackgroundColor: color,
        pointBorderWidth: 0,
      };
    }),
  };
});
const options = computed(() => ({
  responsive: true, maintainAspectRatio: false, animation: false as const,
  scales: {
    y: {
      beginAtZero: true, border: { display: false }, grid: { color: colors.value?.line, drawTicks: false },
      ticks: { color: colors.value?.ink, maxTicksLimit: 6, padding: 10, precision: mode.value === 'storage' ? 2 : 0 },
    },
    x: {
      offset: points.value.length === 1, border: { display: false }, grid: { display: false },
      ticks: { color: colors.value?.ink, maxRotation: 0, maxTicksLimit: 7, padding: 7 },
    },
  },
  plugins: { legend: { display: false }, tooltip: { mode: 'index' as const, intersect: false } },
}));
</script>

<style scoped>
.chart { display:flex; flex-direction:column; padding:20px var(--inset) 12px }
.chart-toolbar,.picker,.ranges,.legend,.legend span { display:flex; align-items:center; gap:9px }
.chart-toolbar { justify-content:space-between; flex-wrap:wrap }
.picker { position:relative; min-height:32px }
.picker .iconify { font-size:12px; color:rgb(var(--ink-2)) }
.picker select { position:absolute; inset:0; width:100%; opacity:0; cursor:pointer }
.picker:focus-within { outline:2px solid rgb(var(--free)); outline-offset:3px }
.picker:hover { color:var(--purple) }
.ranges { border-radius:9px; background:rgb(var(--bg)); padding:3px; gap:2px; flex-wrap:wrap }
.ranges button { font-size:12px; padding:2px 11px; color:rgb(var(--ink-2)); border-radius:7px; font-weight:500 }
.ranges button:hover { color:rgb(var(--ink)) }
.ranges button[aria-pressed=true] { color:var(--purple); background:var(--wash); font-weight:600 }
.legend { margin:13px 0; gap:20px; font-size:13px; color:rgb(var(--ink-2)); flex-wrap:wrap }
.legend i { width:9px; height:9px; border-radius:50% }
.plot { flex:1; min-height:214px; position:relative }
.plot :deep(canvas) { position:absolute; inset:0 }
@media(max-width:600px) {
  .ranges { width:100% }
  .ranges button { flex:auto; padding:3px 6px }
  .legend { margin-block:8px }
  .plot { min-height:180px }
}
</style>
