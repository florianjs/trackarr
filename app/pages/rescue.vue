<template>
  <RescueBoard :guide="article?.guide" :guide-error="!!guideError" :calls="calls ?? []" :pending="pending"
    :failure="failure" @refresh="refresh()" @reload-guide="reloadGuide()" />
</template>

<script setup lang="ts">
import type { Article, RescueCall } from '~~/shared/utils/guides';
const { t } = useI18n();
useHead({ title: () => t('plugins.rescue') });
const [content, list] = await Promise.all([
  useFetch<{ guide: Article | null }>('/api/plugins/rescue'),
  useFetch<RescueCall[]>('/api/rescue'),
]);
const { data: article, error: guideError, refresh: reloadGuide } = content;
const { data: calls, error, pending, refresh } = list;
const failure = computed(() => !error.value ? undefined
  : [401, 403].includes(error.value.statusCode ?? 0) ? 'denied' : 'unavailable');
</script>
