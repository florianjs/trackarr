<template>
  <div class="duration">
    <label v-for="unit in units" :key="unit.factor">
      <input class="input" type="number" min="0" :max="unit.max" :value="unit.value" :aria-label="unit.name"
        @input="change($event, unit.factor, unit.value)" />
      <span>{{ unit.name }}</span>
    </label>
  </div>
</template>

<script setup lang="ts">
const seconds = defineModel<number>({ required: true });
const props = defineProps<{ max: number }>();
const { t } = useI18n();
const units = computed(() => [
  { factor: 3600, value: Math.floor(seconds.value / 3600), max: props.max / 3600, name: t('quests.hours') },
  { factor: 60, value: Math.floor(seconds.value / 60) % 60, max: 59, name: t('quests.minutes') },
  { factor: 1, value: seconds.value % 60, max: 59, name: t('quests.builder.seconds') },
]);
function change(event: Event, factor: number, previous: number) {
  const input = event.target as HTMLInputElement;
  if (input.validity.valid) seconds.value += (Number(input.value) - previous) * factor;
}
</script>

<style scoped>
.duration { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px }
label { display:flex; flex-direction:column; gap:4px; font-size:12px; color:rgb(var(--ink-2)) }
.input { width:100%; min-width:0; color:rgb(var(--ink)); font-size:15px; font-variant-numeric:tabular-nums }
</style>
