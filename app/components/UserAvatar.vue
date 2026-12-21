<template>
  <span
    class="shrink-0 rounded-full overflow-hidden bg-bg-tertiary border border-border flex items-center justify-center text-text-secondary font-medium select-none"
    :class="size === 'sm' ? 'w-7 h-7 text-xs' : size === 'lg' ? 'w-12 h-12 text-base' : 'w-9 h-9 text-sm'"
    aria-hidden="true"
  >
    <img v-if="url" loading="lazy" :src="url" alt="" class="w-full h-full object-cover" />
    <template v-else>{{ initial }}</template>
  </span>
</template>

<script setup lang="ts">
const props = defineProps<{
  name?: string | null;
  url?: string | null;
  size?: 'sm' | 'md' | 'lg';
}>();

const initial = computed(() => {
  const parts = props.name?.trim().split(/[ _.-]+/u).filter(Boolean) ?? [];
  return parts.slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase() || '?';
});
</script>
