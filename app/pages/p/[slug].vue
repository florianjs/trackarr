<template>
  <SitePage v-if="data" :view="data" @retry="refresh()" />
</template>

<script setup lang="ts">
import type { PageView } from '~~/shared/utils/sitePages';
import { pageSlug, pageText } from '~~/shared/utils/sitePages';
definePageMeta({ key: route => route.path });
const { locale } = useI18n();
const slug = pageSlug.safeParse(useRoute().params.slug);
if (!slug.success) throw createError({ statusCode: 404 });
const { data, error, refresh } = await useAsyncData('page:' + slug.data, usePageLoader<PageView>('/api/pages/' + slug.data));
if (error.value || !data.value) throw createError({ statusCode: error.value?.statusCode ?? 404 });
useHead({ title: () => data.value && pageText(data.value.page.titles, data.value.page.fallback, locale.value) });
</script>
