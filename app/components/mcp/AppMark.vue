<template>
  <span class="app-mark" :class="{ large }" :style="{ '--mark': color }" aria-hidden="true">{{ initial }}</span>
</template>

<script setup lang="ts">
/** Applications have no picture: a letter, in a color that follows the name. */
const props = defineProps<{ name: string; large?: boolean }>();
const colors = ['rgb(var(--free))', 'rgb(var(--seed))', 'rgb(var(--leech))', 'var(--site-tone,rgb(var(--ink)))'];
const initial = computed(() => Array.from(props.name.trim())[0]?.toUpperCase() ?? '?');
const color = computed(() => colors[Array.from(props.name).reduce((sum, letter) => sum + letter.codePointAt(0)!, 0) % colors.length]);
</script>

<style scoped>
.app-mark { display:grid; place-items:center; flex:none; width:40px; height:40px; border-radius:11px; font:600 18px/1 var(--display,var(--font-heading)); color:var(--mark); background:color-mix(in srgb,var(--mark) 13%,rgb(var(--surface))); border:1px solid color-mix(in srgb,var(--mark) 30%,transparent) }
.app-mark.large { width:64px; height:64px; border-radius:18px; font-size:28px }
</style>
