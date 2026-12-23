<template>
  <span v-if="seeders !== undefined || leechers !== undefined" class="swarm num">
    <span v-if="seeders !== undefined" class="up" :title="t('dashboard.columns.seeders')"><span aria-hidden="true">↑</span><span class="sr-only">{{ t('dashboard.columns.seeders') }}</span> {{ seeders.toLocaleString(locale) }}</span>
    <span v-if="leechers !== undefined" class="down" :title="t('dashboard.columns.leechers')"><span aria-hidden="true">↓</span><span class="sr-only">{{ t('dashboard.columns.leechers') }}</span> {{ leechers.toLocaleString(locale) }}</span>
  </span>
</template>
<script setup lang="ts">
const props = defineProps<{ info?: { seeders?: number; leechers?: number }; facts: readonly string[] }>();
const { t, locale } = useI18n();
const seeders = computed(() => props.facts.includes('seeders') ? props.info?.seeders : undefined);
const leechers = computed(() => props.facts.includes('leechers') ? props.info?.leechers : undefined);
</script>
<style scoped>
/* Always on a picture: same dark plate and bright colours in both themes */
.swarm { display:inline-flex; gap:8px; padding:4px 8px; border:1px solid #ffffff30; border-radius:5px; background:#0b0a14c9; backdrop-filter:blur(14px); font-size:12px; font-weight:600; line-height:1.25; white-space:nowrap }
.up { color:#5ee9a0 }
.down { color:#ffc05c }
</style>
