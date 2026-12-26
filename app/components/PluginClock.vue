<template>
  <div class="clock" role="timer">
    <div class="digits">
      <div v-for="(unit, index) in units" :key="unit">
        <b>{{ values ? String(values[index]).padStart(2, '0') : '··' }}</b>
        <span>{{ t('plugins.' + unit) }}</span>
      </div>
    </div>
    <time :datetime="endsAt">{{ formatted }}</time>
  </div>
</template>

<script setup lang="ts">
const props = defineProps<{ endsAt: string }>();
const emit = defineEmits<{ expired: [] }>();
const { t, locale } = useI18n();
const units = ['days', 'hours', 'minutes', 'seconds'];
const now = ref(0);
const deadline = computed(() => Date.parse(props.endsAt));
const formatted = computed(() => now.value ? new Intl.DateTimeFormat(locale.value, {
  dateStyle: 'long', timeStyle: 'short',
}).format(deadline.value) : '');
const values = computed(() => {
  if (!now.value) return null;
  const seconds = Math.max(0, Math.ceil((deadline.value - now.value) / 1000));
  return [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60];
});
let timer: ReturnType<typeof setTimeout>;
onMounted(() => {
  function tick() {
    now.value = Date.now();
    // A fast device clock can reach zero while the server still reports
    // the same deadline. Recheck until the parent removes or rekeys us.
    const expired = now.value >= deadline.value;
    timer = setTimeout(tick, expired ? 15000 : 1000);
    if (expired) emit('expired');
  }
  tick();
});
onBeforeUnmount(() => clearTimeout(timer));
</script>

<style scoped>
.clock { container-type:inline-size }
.digits { display:grid; grid-template-columns:repeat(4,1fr); margin:1.35rem 0 1rem; text-align:center }
.digits > div + div { border-inline-start:1px solid color-mix(in srgb,currentColor 22%,transparent) }
b { display:block; font-family:var(--clock-font,'Space Grotesk',sans-serif); font-size:clamp(20px,11cqi,64px); font-weight:600; line-height:1; letter-spacing:-.05em; font-variant-numeric:tabular-nums }
span { display:block; margin-top:.4rem; font-size:clamp(10px,3cqi,14px); opacity:.82; overflow-wrap:anywhere }
time { display:block; font-size:.875rem; min-height:1.4em; text-align:center; opacity:.9 }
</style>
