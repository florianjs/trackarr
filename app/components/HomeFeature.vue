<template>
  <HomeShowcase part="hero" :home="home" :films="[]" :slides="slides" />
</template>

<script setup lang="ts">
import { previewLanguageKey, homeSlides, posterFilms } from '~/utils/home';
import type { HomePosters } from '~/utils/home';
import type { HomeSettings } from '~~/shared/utils/appearance';

const props = defineProps<{ greeting: string; home: HomeSettings; preview?: boolean; featured?: HomePosters['featured'] }>();
const { locale } = useI18n();
const previewLanguage = inject(previewLanguageKey, ref(''));
const appearance = useAppearance();
const selection = props.preview ? useHomeSelection(() => props.home) : null;
// An open tab may still show the hero after the saved layout hid it.
const fallback = props.preview || props.featured ? null : useFetch('/api/posters/featured');
await Promise.all([selection, fallback]);
const slides = computed(() => {
  const featured = props.featured ?? fallback?.data.value;
  const rows = selection?.data.value ?? featured?.rows ?? [];
  const home = props.preview ? props.home : { ...props.home, ...featured?.settings };
  return homeSlides(home, posterFilms(rows), appearance.value.images.homeBanner, props.greeting, props.preview ? previewLanguage.value : locale.value);
});
</script>
