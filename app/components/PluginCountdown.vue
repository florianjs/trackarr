<template>
  <section class="card countdown">
    <div class="flex items-center gap-2 text-sm font-medium"><Icon name="ph:timer" />{{ t('plugins.countdown') }}</div>
    <h2 class="mt-4 text-2xl font-semibold">{{ config.title }}</h2>
    <PluginClock :key="config.endsAt" :ends-at="config.endsAt" @expired="$emit('expired')" />
  </section>
</template>

<script setup lang="ts">
import type { PluginConfig } from '~~/shared/utils/sitePlugins';
defineProps<{ config: Extract<PluginConfig, { id: 'countdown' }> }>();
defineEmits<{ expired: [] }>();
const { t } = useI18n();
</script>

<style scoped>
.countdown { isolation:isolate; position:relative; overflow:hidden; padding:clamp(18px,3vw,28px); overflow-wrap:anywhere; display:flex; flex-direction:column; justify-content:center }
.countdown::before { content:''; position:absolute; z-index:-1; inset:0; background:repeating-radial-gradient(circle at 97% -12%,transparent 0 19px,rgb(var(--free)/.14) 20px 21px); mask-image:linear-gradient(225deg,#000,transparent 58%) }
.countdown > div:first-child { color:var(--site-tone,rgb(var(--free))) }
</style>
