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
if (selection) await selection;
const slides = computed(() => {
  const rows = selection?.data.value ?? props.featured?.rows ?? [];
  const home = props.preview ? props.home : { ...props.home, ...props.featured?.settings };
  return homeSlides(home, posterFilms(rows), appearance.value.images.homeBanner, props.greeting, props.preview ? previewLanguage.value : locale.value);
});
</script>
