<template>
  <HomeShowcase part="hero" :home="home" :films="[]" :slides="slides" />
</template>

<script setup lang="ts">
import { previewLanguageKey, homeSlides, posterFilms } from '~/utils/home';
import type { HomeSettings } from '~~/shared/utils/appearance';

const props = defineProps<{ greeting: string; home: HomeSettings; preview?: boolean }>();
const { locale } = useI18n();
const previewLanguage = inject(previewLanguageKey, ref(''));
const appearance = useAppearance();
const selection = props.preview ? useHomeSelection(() => props.home) : null;
const live = props.preview ? null : useFetch('/api/posters/featured');
await Promise.all([selection, live]);
const slides = computed(() => {
  const rows = selection?.data.value ?? live?.data.value?.rows ?? [];
  const home = props.preview ? props.home : { ...props.home, ...live?.data.value?.settings };
  return homeSlides(home, posterFilms(rows), appearance.value.images.homeBanner, props.greeting, props.preview ? previewLanguage.value : locale.value);
});
</script>
