<template>
  <nav v-if="pages > 1" class="pager" :class="{ compact }" :aria-label="label">
    <span v-if="!compact" class="summary">{{ label }}</span>
    <button type="button" :disabled="page <= 1" :aria-label="t('torrents.list.previous')" @click="go(page - 1)">
      <Icon name="ph:caret-left-bold" class="rtl:-scale-x-100" />
    </button>
    <span v-if="compact" class="num text-xs">{{ page }} / {{ pages }}</span>
    <template v-for="(n, i) of pageWindow(page, pages)" v-else :key="i">
      <span v-if="n === null" aria-hidden="true">…</span>
      <button v-else type="button" :aria-current="page === n ? 'page' : undefined"
        :aria-label="t('common.pageOf', { page: n, pages })" @click="go(n)">{{ n }}</button>
    </template>
    <button type="button" :disabled="page >= pages" :aria-label="t('torrents.list.next')" @click="go(page + 1)">
      <Icon name="ph:caret-right-bold" class="rtl:-scale-x-100" />
    </button>
  </nav>
</template>

<script setup lang="ts">
import { pageWindow } from '~~/shared/utils/listPages';
const props = defineProps<{ page: number; pages: number; compact?: boolean; anchor?: string }>();
const emit = defineEmits<{ 'update:page': [page: number] }>();
const { t } = useI18n();
const label = computed(() => t('common.pageOf', { page: props.page, pages: props.pages }));
function go(n: number) {
  if (n === props.page || n < 1 || n > props.pages) return;
  emit('update:page', n);
  if (props.anchor) {
    const top = document.getElementById(props.anchor)?.getBoundingClientRect().top;
    if (top != null && top < 64) window.scrollBy(0, top - 72);
  }
}
</script>

<style scoped>
.pager {
  --tone:var(--site-tone,rgb(var(--ink)));
  display:flex; align-items:center; justify-content:center; flex-wrap:wrap;
  gap:4px; padding-block:14px; font-size:13px; font-weight:500;
  color:rgb(var(--ink-2)); font-variant-numeric:tabular-nums;
}
.summary { margin-inline-end:auto; font-size:12px }
button { display:grid; place-items:center; min-width:34px; height:34px; padding:0 6px; border-radius:9px; transition:background .15s }
button:disabled { opacity:.38; cursor:default }
button:enabled:hover { background:rgb(var(--ink)/.08); color:rgb(var(--ink)) }
button[aria-current] { background:color-mix(in srgb,var(--tone) 15%,transparent); color:var(--tone); font-weight:600 }
.compact { padding:0; gap:7px }
.compact button { border:1px solid rgb(var(--line)); background:rgb(var(--surface)/.5); min-width:30px; height:30px }
@media(max-width:680px) {
  .summary { display:none }
  .pager { gap:2px }
  button { min-width:27px; padding:0 3px }
}
@media(pointer:coarse) { .pager button { min-width:36px; height:40px } }
</style>
