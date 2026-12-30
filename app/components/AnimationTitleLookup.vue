<script setup lang="ts">
import { animationNames, type AnimationProvider, type PosterSearchResult } from '~~/shared/utils/animation';
import { matchReleaseTitle } from '~~/shared/utils/release/seedDraft';
import { parseReleaseName } from '~~/shared/utils/release/releaseName';

const props = defineProps<{ title: string; filename: string }>();
const emit = defineEmits<{ pick: [source: AnimationProvider, item: PosterSearchResult] }>();
const { t } = useI18n();
const { animation } = useTitleSources();
const searching = ref(false);
const error = ref('');
const results = ref<PosterSearchResult[]>();
const source = ref<AnimationProvider>();
const selected = ref<PosterSearchResult>();
let requestId = 0;

function reset() {
  requestId++;
  searching.value = false;
  results.value = undefined;
  selected.value = undefined;
  error.value = '';
}

watch(() => props.title, value => {
  if (value !== selected.value?.title) reset();
});
onBeforeUnmount(reset);

function pick(item?: PosterSearchResult) {
  if (!item || !source.value) return;
  selected.value = item;
  emit('pick', source.value, item);
}

async function search(provider: AnimationProvider) {
  const q = props.title.trim();
  if (!q || searching.value) return;
  reset();
  const current = requestId;
  searching.value = true;
  source.value = provider;
  try {
    const matches = await $fetch<PosterSearchResult[]>('/api/animation/search', {
      method: 'POST', body: { source: provider, q },
    });
    if (current !== requestId || props.title.trim() !== q) return;
    results.value = matches;
    const release = parseReleaseName(props.filename);
    const kind = release.season !== null || release.episode !== null ? 'tv' : undefined;
    pick(matchReleaseTitle(matches, q, release.year, kind, provider, release.season));
  } catch {
    if (current === requestId) error.value = t('poster.providerFailed', { source: animationNames[provider] });
  } finally {
    if (current === requestId) searching.value = false;
  }
}
</script>

<template>
  <div v-if="animation.length" class="mt-2 space-y-2 text-xs">
    <div class="flex flex-wrap gap-2">
      <button v-for="provider in animation" :key="provider" class="btn btn-secondary !py-1.5 text-xs" type="button"
        :disabled="searching || !title.trim() || title.trim().length > 200" @click="search(provider)">
        <Icon :name="searching && source === provider ? 'ph:circle-notch' : 'ph:magnifying-glass'" />
        {{ t('poster.searchProvider', { source: animationNames[provider] }) }}
      </button>
    </div>
    <p class="text-text-muted">{{ t('seed.titleLookup') }}</p>
    <p v-if="error" role="alert" class="text-error">{{ error }}</p>
    <p v-else-if="results && !results.length" role="status">{{ t('poster.noResults') }}</p>
    <select v-else-if="results?.length && source" class="input w-full min-w-0 text-xs"
      :aria-label="animationNames[source]" :value="selected?.id ?? ''"
      @change="pick(results?.find(item => item.id === Number(($event.target as HTMLSelectElement).value)))">
      <option disabled value="">{{ t('seed.review') }}</option>
      <option v-for="item in results" :key="item.id" :value="item.id">
        {{ item.title }} {{ item.year || '' }} · {{ t(item.kind === 'movie' ? 'poster.movie' : 'poster.tv') }} · {{ animationNames[source] }} #{{ item.id }}
      </option>
    </select>
  </div>
</template>
