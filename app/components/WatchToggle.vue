<template>
  <button v-if="watchlist.enabled" type="button" class="watch" :aria-pressed="on" :title="label" :aria-label="name ? `${label} · ${name}` : label" @click="toggle">
    <Icon :name="on ? 'ph:bookmark-simple-fill' : 'ph:bookmark-simple'" aria-hidden="true" />
    <span v-if="text">{{ text }}</span>
  </button>
</template>

<script setup lang="ts">
import type { WatchType } from '~~/shared/utils/watchlist';

const props = defineProps<{
  type: WatchType;
  /** Info hash or uploader id */
  target: string;
  /** Tells apart the buttons of a list for screen readers */
  name?: string;
  labelled?: boolean;
}>();
const emit = defineEmits<{ changed: [on: boolean] }>();
const { t } = useI18n();
const watchlist = useWatchlist();
onMounted(() => {
  watch(() => watchlist.enabled, enabled => {
    if (enabled) void watchlist.load();
  }, { immediate: true });
});

const on = computed(() => watchlist.has(props.type, props.target));
// One name for both states: aria-pressed carries the state
const label = computed(() => t(`watchlist.toggle.${props.type}`));
const text = computed(() => props.labelled ? t(`watchlist.${on.value ? 'on' : 'off'}.${props.type}`) : '');
async function toggle() {
  if (await watchlist.toggle(props.type, props.target, t)) emit('changed', on.value);
}
</script>

<style scoped>
.watch[aria-pressed=true] { color:var(--tone,var(--site-tone,rgb(var(--ink)))) }
</style>
