<template>
  <section v-if="posters.length" :aria-label="t('poster.latest')">
    <div class="flex items-center justify-between mb-2">
      <h2 class="text-xs text-text-muted">{{ t('poster.latest') }}</h2>
      <div class="flex gap-1">
        <button type="button" class="btn btn-ghost !px-2 !py-1" :aria-label="t('poster.previous')" @click="scroll(-1)">
          <Icon name="ph:caret-left" class="block rtl:-scale-x-100" aria-hidden="true" />
        </button>
        <button type="button" class="btn btn-ghost !px-2 !py-1" :aria-label="t('poster.next')" @click="scroll(1)">
          <Icon name="ph:caret-right" class="block rtl:-scale-x-100" aria-hidden="true" />
        </button>
      </div>
    </div>
    <!-- CSS scroll snapping: swipe on touch screens, buttons elsewhere -->
    <ul ref="track" class="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2">
      <li v-for="p in posters" :key="p.infoHash" class="snap-start shrink-0" :class="compact ? 'w-20 sm:w-24' : 'w-28 sm:w-32'">
        <NuxtLink :to="`/torrents/${p.infoHash}`" class="group block" :title="p.name">
          <img
            :src="`/uploads/${p.poster}`"
            :alt="t('poster.alt', { name: p.name })"
            class="w-full aspect-[2/3] object-cover rounded-md border border-border bg-bg-tertiary group-hover:border-border-hover transition-colors"
            loading="lazy"
          />
          <p class="mt-1.5 text-xs text-text-secondary line-clamp-2 group-hover:text-text-primary">{{ p.name }}</p>
        </NuxtLink>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
defineProps<{ compact?: boolean }>();
const { t } = useI18n();
// Before the await: the home page reloads the list after an upload
let reload: () => Promise<void> = async () => {};
defineExpose({ refresh: () => reload() });

const { data, refresh } = await useFetch<{ infoHash: string; name: string; poster: string | null }[]>('/api/posters/latest');

const posters = computed(() => data.value?.slice(0, 24).filter(p => p.poster) ?? []);
const track = ref<HTMLElement | null>(null);
reload = refresh;

/** One screen of posters forward or back, in reading order (RTL aware) */
function scroll(step: 1 | -1) {
  const el = track.value;
  if (!el) return;
  const rtl = getComputedStyle(el).direction === 'rtl';
  el.scrollBy({ left: step * (rtl ? -1 : 1) * el.clientWidth * 0.8, behavior: 'smooth' });
}
</script>
