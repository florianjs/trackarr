<template>
  <div class="space-y-2">
    <label v-if="!hideTitle"
      class="text-xs font-medium text-text-muted ms-1"
      >{{ t('mediaIds.label') }} ({{ t('common.optional') }})</label
    >
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
      <input
        v-model="model.imdbId"
        type="text"
        class="input w-full !py-2 text-xs font-mono"
        :placeholder="t('mediaIds.imdbPlaceholder')"
        :aria-label="t('mediaIds.serviceId', { service: 'IMDb' })"
      />
      <input
        v-model="model.tmdbId"
        type="text"
        inputmode="numeric"
        class="input w-full !py-2 text-xs font-mono"
        :placeholder="t('mediaIds.tmdbPlaceholder')"
        :aria-label="t('mediaIds.serviceId', { service: 'TMDb' })"
      />
      <input
        v-model="model.tvdbId"
        type="text"
        inputmode="numeric"
        class="input w-full !py-2 text-xs font-mono"
        :placeholder="t('mediaIds.tvdbPlaceholder')"
        :aria-label="t('mediaIds.serviceId', { service: 'TheTVDB' })"
      />
    </div>
    <p class="text-xs text-text-muted ms-1">
      {{ t('mediaIds.help') }}
    </p>
  </div>
</template>

<script setup lang="ts">
export interface MediaIdsModel {
  imdbId: string;
  tmdbId: string;
  tvdbId: string;
}

defineProps<{ hideTitle?: boolean }>();
const { t } = useI18n();
const model = defineModel<MediaIdsModel>({ required: true });
</script>
