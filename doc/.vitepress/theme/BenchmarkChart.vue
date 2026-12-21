<script setup lang="ts">
import { computed, ref } from 'vue'

interface Metric {
  name: string
  unit: string
  values: number[]
  takeaway: string
  target?: number
}

const props = defineProps<{
  title: string
  labels: string[]
  metrics: Metric[]
}>()

const selected = ref(0)
const metric = computed(() => props.metrics[selected.value])
const maximum = computed(() => Math.max(...metric.value.values, metric.value.target ?? 0))
const percentage = (value: number) => (value / maximum.value) * 100 + '%'
const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
</script>

<template>
  <figure class="bench">
    <figcaption>{{ title }}</figcaption>
    <div v-if="metrics.length > 1" class="switch" role="group" :aria-label="title">
      <button v-for="(item, index) in metrics" :key="item.name" type="button"
              :aria-pressed="selected === index" @click="selected = index">
        {{ item.name }}
      </button>
    </div>
    <div aria-live="polite" aria-atomic="true">
      <div v-if="metric.target" class="target">Target {{ metric.target }} {{ metric.unit }}</div>
      <div v-for="(value, index) in metric.values" :key="labels[index]" class="sample">
        <div class="reading">
          <span>{{ labels[index] }}</span>
          <strong>{{ format.format(value) }}{{ metric.unit === '/s' ? '' : ' ' }}{{ metric.unit }}</strong>
        </div>
        <div class="rail" aria-hidden="true">
          <div class="bar" :class="{ highlight: index === metric.values.length - 1 }"
               :style="{ width: percentage(value) }"></div>
          <span v-if="metric.target" :style="{ left: percentage(metric.target) }"></span>
        </div>
      </div>
      <div class="takeaway">{{ metric.takeaway }}</div>
    </div>
  </figure>
</template>

<style scoped>
.bench {
  --ink: #06665e;
  --wash: #edf8f5;
  --bar: #78859d;
  margin: 20px 0;
  padding: clamp(14px, 3vw, 24px);
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  font-size: 14px;
  line-height: 1.5;
}
.dark .bench {
  --ink: #85decf;
  --wash: #102723;
  --bar: #7e8ba6;
}
figcaption { font-size: 16px; font-weight: 650; }
.switch {
  display: flex;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  padding: 3px;
  border-radius: 9px;
  margin: 14px 0;
}
button {
  flex: 1;
  padding: 7px 3px;
  border-radius: 6px;
  color: var(--vp-c-text-2);
  font-size: 13px;
  font-weight: 550;
}
button[aria-pressed="true"] { color: var(--vp-c-bg); background: var(--vp-c-text-1); }
button:hover:not([aria-pressed="true"]) { color: var(--vp-c-text-1); }
button:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
.target { display: flex; align-items: center; gap: 7px; color: var(--vp-c-text-2); font-size: 13px; }
.target::before, .rail span { content: ''; height: 16px; border-left: 2px dashed var(--vp-c-text-1); }
.sample { margin-top: 16px; }
.reading { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; }
strong { white-space: nowrap; font-variant-numeric: tabular-nums; }
.rail { margin-top: 6px; position: relative; background: var(--vp-c-bg-mute); }
.rail, .bar { height: 10px; border-radius: 3px; }
.bar { background: var(--bar); }
.highlight { background: var(--ink); }
.rail span { position: absolute; top: -3px; box-shadow: 0 0 0 1px var(--vp-c-bg); background: var(--vp-c-bg); }
.takeaway {
  margin-top: 22px;
  padding: 12px 14px;
  border-radius: 7px;
  background: var(--wash);
  color: var(--ink);
  font-weight: 500;
}
</style>
