<template>
  <div>
    <SettingsGroup :label="t('appearance.home.' + home.design)">
      <label v-if="home.design === 'crystal'" class="flex flex-wrap gap-3 items-center text-sm">
        {{ t('appearance.home.blur') }}
        <input v-model.number="home.blur" type="range" min="0" max="64" />
        <output>{{ home.blur }} px</output>
      </label>
      <label v-else-if="toggle" class="flex gap-2 items-center text-sm">
        <input v-model="home[toggle]" type="checkbox" />
        {{ t('appearance.home.' + toggle) }}
      </label>
    </SettingsGroup>
    <SettingsGroup :label="t('appearance.home.header')" :description="t('appearance.home.headerHint')">
      <select v-model="home.header" class="input w-full" :aria-label="t('appearance.home.header')">
        <option v-for="id in HOME_HEADERS" :key="id" :value="id">{{ t('appearance.home.' + id) }}</option>
      </select>
    </SettingsGroup>
    <template v-if="home.design !== 'classic'">
      <SettingsGroup :label="t('appearance.home.hero')" :description="t('appearance.home.sourceHint')">
        <select v-model="home.source" class="input w-full" :aria-label="t('appearance.home.hero')">
          <option value="auto">{{ t('appearance.home.auto') }}</option>
          <option value="manual">{{ t('appearance.home.manual') }}</option>
        </select>
        <label v-if="home.source === 'auto'" class="mt-4 flex gap-2 items-center text-sm">
          <input v-model="home.rotate" type="checkbox" />{{ t('appearance.home.rotate') }}
        </label>
        <div v-else class="mt-3 space-y-3">
          <label class="block text-sm">{{ t('appearance.home.title') }}
            <input v-model="home.title" maxlength="80" class="input w-full mt-1" />
          </label>
          <label class="block text-sm">{{ t('appearance.home.description') }}
            <textarea v-model="home.description" maxlength="280" rows="3" class="input w-full mt-1" />
          </label>
          <label class="block text-sm">{{ t('appearance.home.banner') }}
            <select v-model="home.bannerHash" :aria-label="t('appearance.home.banner')" class="input w-full mt-1">
              <option :value="undefined">{{ t('appearance.images.homeBanner') }}</option>
              <option v-for="row in banners" :key="row.infoHash" :value="row.infoHash">{{ row.name }}</option>
            </select>
          </label>
          <p class="text-sm text-text-secondary">{{ t('appearance.tabs.images') }} → {{ t('appearance.images.homeBanner') }}</p>
        </div>
      </SettingsGroup>
    </template>
  </div>
</template>

<script setup lang="ts">
import { HOME_HEADERS, type HomeSettings } from '~~/shared/utils/appearance';
import type { HomePoster } from '~/utils/home';

const home = defineModel<HomeSettings>({ required: true });
const { t } = useI18n();
const toggle = computed(() => ({
  crystal: null, cinema: 'showPoster', gallery: 'fan', editorial: 'imageLeft', classic: 'compactPosters',
} as const)[home.value.design]);
const { data } = useFetch<HomePoster[]>('/api/posters/latest', {
  query: { include: computed(() => home.value.bannerHash) },
});
const banners = computed(() => data.value?.filter(row => row.banner) ?? []);
</script>
