<template>
  <button v-if="demo" type="button" disabled class="opacity-60 cursor-not-allowed"
    :title="t('common.demoDownloads')" :aria-label="t('common.demoDownloads')">
    <Icon name="ph:lock-simple-bold" aria-hidden="true" />
    <span v-if="!name">{{ t('torrents.detail.download') }}</span>
  </button>
  <a v-else :href="'/api/torrents/' + hash + '/download'" download
    :title="t('torrents.detail.download')"
    :aria-label="name ? t('torrents.detail.download') + ' ' + name : undefined">
    <slot />
  </a>
</template>

<script setup lang="ts">
defineProps<{ hash: string; name?: string }>();
const demo = useDemoMode();
const { t } = useI18n();
</script>
