<script setup lang="ts">
import { computed, ref } from 'vue'

const seeders = ref(180000)
const leechers = ref(20000)
const seedSeconds = ref(600)
const downloadSeconds = ref(600)
const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const rate = computed(() => {
  const valid = [seeders.value, leechers.value, seedSeconds.value, downloadSeconds.value]
    .every(value => Number.isSafeInteger(value) && value >= 0)
  if (!valid || !seedSeconds.value || !downloadSeconds.value ||
      seedSeconds.value > 4294967295 || downloadSeconds.value > 4294967295) return null
  return seeders.value / seedSeconds.value + leechers.value / downloadSeconds.value
})
</script>

<template>
  <div class="estimate">
    <div class="fields">
      <label>Seeders<input v-model.number="seeders" type="number" min="0"></label>
      <label>Seed interval (s)<input v-model.number="seedSeconds" type="number" min="1"></label>
      <label>Leechers<input v-model.number="leechers" type="number" min="0"></label>
      <label>Download interval (s)<input v-model.number="downloadSeconds" type="number" min="1"></label>
    </div>
    <output aria-live="polite">
      <template v-if="rate !== null">
        <strong>{{ rate > 0 && rate < 0.01 ? '<0.01' : format.format(rate) }}</strong>
        periodic announces per second
      </template>
      <template v-else>Use whole numbers, non-negative counts and intervals of 1 to 4,294,967,295 seconds.</template>
    </output>
  </div>
</template>

<style scoped>
.estimate { background: var(--vp-c-bg-soft); padding: 1rem; border-radius: 12px; }
.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .75rem; }
label { font-size: .9rem; font-weight: 500; }
input { display: block; width: 100%; margin-top: .25rem; padding: .5rem; border: 1px solid var(--vp-c-divider); border-radius: 6px; background: var(--vp-c-bg); }
input:focus-visible { outline: 2px solid var(--vp-c-brand-1); }
output { display: block; margin-top: 1rem; }
strong { font-size: 1.3rem; font-variant-numeric: tabular-nums; }
@media (max-width: 480px) { .fields { grid-template-columns: 1fr; } }
</style>
