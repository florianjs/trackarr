<template>
  <span :class="gradient && ['iridescent', motion]" :style="gradient ? { '--stops': gradient } : { color: nameColor(value) ?? fallback ?? undefined }"><slot /></span>
</template>
<script setup lang="ts">
import { nameColor, nameGradient } from '~~/shared/utils/cosmetics';
const props = defineProps<{value?:number; fallback?:string|null}>();
const motion = computed(() => {
  const id = props.value ?? 0;
  if ([19,27,32].includes(id)) return 'lava';
  if ([14,20,24,33].includes(id)) return 'current';
  if ([18,26,36].includes(id)) return 'scan';
  if ([15,21,22,31].includes(id)) return 'shine';
  return ['glow','sweep','prism'][id % 3];
});
const gradient = computed(() => nameGradient(props.value));
</script>
<style scoped>
.iridescent {
  background:linear-gradient(105deg,var(--stops)) 0 50% / 230% 100%;
  background-clip:text; color:transparent; font-weight:700;
}
@media (prefers-reduced-motion:no-preference) {
  .iridescent { animation:prism 4s ease-in-out infinite alternate }
  .lava { background-image:linear-gradient(0deg,var(--stops)); background-size:100% 280%; animation:lift 2.6s ease infinite alternate }
  .current { background-image:radial-gradient(ellipse at center,var(--stops)); background-size:200% 180%; animation:prism 3.5s ease-in-out infinite alternate }
  .scan { animation:prism 4s steps(14) infinite alternate }
  .shine { background-image:linear-gradient(115deg,transparent 40%,rgb(var(--ink)) 50%,transparent 60%),linear-gradient(90deg,var(--stops)); animation:shine 3.8s ease-in-out infinite }
  .glow { animation:prism 6s ease infinite alternate, pulse 2.4s ease-in-out infinite alternate }
  .sweep { background-size:300% 100%; animation:prism 2.8s cubic-bezier(.45,0,.2,1) infinite alternate-reverse }
}
@keyframes lift { from { background-position:50% 0 } to { background-position:50% 100% } }
@keyframes shine { 0% { background-position:100% 0,50% 50% } 65%,100% { background-position:0 0,50% 50% } }
@keyframes pulse { from { filter:drop-shadow(0 0 0 transparent) } to { filter:drop-shadow(0 0 4px rgb(var(--ink)/.32)) } }
@keyframes prism { to { background-position:100% 50% } }
@media (forced-colors:active) { .iridescent { background:none; color:CanvasText } }
</style>
