<template>
  <HomeShowcase :home="home" :films="films" :slides="slides"><slot /></HomeShowcase>
</template>

<script setup lang="ts">
import { homeSlides, posterFilms, type HomePoster } from '~/utils/home';
import type { HomeSettings } from '~~/shared/utils/appearance';

const props = defineProps<{ greeting: string; home: HomeSettings; preview?: boolean }>();
const appearance = useAppearance();
defineExpose({ refresh: () => refresh() });
const { data, refresh } = await useFetch<HomePoster[]>('/api/posters/latest', {
  key: props.preview ? 'home:preview' : 'home:latest',
  query: { include: computed(() => props.home.bannerHash) },
});

const films = computed(() => posterFilms(data.value?.slice(0, 24) ?? []));
const slides = computed(() => {
  const pinned = data.value?.find(row => row.pinned);
  const selection = pinned && props.home.source === 'manual' && (props.home.bannerHash || !props.preview)
    ? posterFilms([pinned])[0]?.backdrop : null;
  return homeSlides(props.home, films.value, selection || appearance.value.images.homeBanner, props.greeting);
});
</script>
