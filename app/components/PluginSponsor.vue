<template>
  <aside class="partner card">
    <img :src="creative.image" :alt="creative.alt" referrerpolicy="no-referrer" @error="emit('unavailable')" />
    <div class="copy">
      <span class="byline"><Icon name="ph:handshake-duotone" />{{ t('plugins.sponsored') }}</span>
      <h2 dir="auto">{{ creative.title }}</h2>
      <a v-if="!preview && creative.destination" :href="creative.destination" target="_blank"
        rel="sponsored noopener noreferrer" referrerpolicy="no-referrer">
        <bdi>{{ creative.host }}</bdi><Icon name="ph:arrow-up-right" />
      </a>
      <span v-else class="domain"><bdi>{{ creative.host }}</bdi></span>
    </div>
  </aside>
</template>

<script setup lang="ts">
import type { SponsorCard } from '~~/shared/utils/sponsor';
const props = defineProps<{ creative: SponsorCard; preview?: boolean }>();
const emit = defineEmits<{ unavailable: [] }>();
const { t } = useI18n();
let timer: ReturnType<typeof setTimeout>;
function expire() {
  const left = Date.parse(props.creative.endsAt) - Date.now();
  if (left <= 0) emit('unavailable');
  else timer = setTimeout(expire, Math.min(left, 2147483647));
}
onMounted(() => { if (!props.preview) expire(); });
onBeforeUnmount(() => clearTimeout(timer));
</script>

<style scoped>
.partner { display:grid; grid-template-columns:min(38%,340px) 1fr; align-items:center; gap:clamp(20px,4cqi,54px); padding:14px; overflow-wrap:anywhere; background:linear-gradient(112deg,rgb(var(--free)/.09),transparent),rgb(var(--raised)) }
img { width:100%; max-height:190px; object-fit:contain; border-radius:10px }
.copy { padding:8px 12px 8px 0; min-width:0 }
.byline,a,.domain { display:inline-flex; gap:7px; align-items:center; font-size:.875rem; color:rgb(var(--ink-2)) }
.byline { letter-spacing:.06em; text-transform:uppercase; font-weight:600; font-size:11px }
.byline :deep(svg) { font-size:18px }
h2 { font:600 clamp(21px,3.2cqi,36px)/1.15 var(--site-title,'Space Grotesk',sans-serif); letter-spacing:-.03em; margin:6px 0 10px }
a { min-height:32px; text-decoration:underline; text-underline-offset:4px }
a:hover { color:var(--site-tone) }
@container (max-width:520px) {
  .partner { grid-template-columns:1fr; gap:8px }
  img { max-height:unset; aspect-ratio:16/9 }
  .copy { padding:8px }
}
</style>
