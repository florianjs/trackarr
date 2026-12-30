<template>
  <button v-if="demo" type="button" disabled class="opacity-60 cursor-not-allowed"
    :title="t('common.demoDownloads')" :aria-label="t('common.demoDownloads')">
    <Icon name="ph:lock-simple-bold" aria-hidden="true" />
    <span v-if="!name">{{ t('torrents.detail.download') }}</span>
  </button>
  <!-- Icon only, but still focusable: the reason stays reachable by keyboard and screen reader -->
  <button v-else-if="canDownload === false && compact" type="button" aria-disabled="true" class="opacity-60 cursor-not-allowed"
    :title="t('torrents.detail.downloadRestrictedHint')"
    :aria-label="name ? t('torrents.detail.downloadRestrictedHint') + ' ' + name : t('torrents.detail.downloadRestrictedHint')">
    <Icon name="ph:lock-simple-bold" aria-hidden="true" />
  </button>
  <button v-else-if="canDownload === false" type="button" disabled class="opacity-60 cursor-not-allowed"
    :title="t('torrents.detail.downloadRestrictedHint')"
    :aria-label="name ? t('torrents.detail.downloadRestrictedHint') + ' ' + name : t('torrents.detail.downloadRestrictedHint')">
    <Icon name="ph:lock-simple-bold" aria-hidden="true" />
    <span>{{ t('torrents.detail.downloadRestrictedHint') }}</span>
  </button>
  <a v-else :href="'/api/torrents/' + hash + '/download'" download
    :title="t('torrents.detail.download')"
    :aria-label="name ? t('torrents.detail.download') + ' ' + name : undefined">
    <slot />
  </a>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ hash: string; name?: string; canDownload?: boolean; compact?: boolean }>(), {
  canDownload: true,
});
const demo = useDemoMode();
const { t } = useI18n();
</script>
