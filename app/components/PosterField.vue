<template>
  <div class="space-y-2" :class="{ artwork: studio }">
    <label class="text-xs font-medium text-text-muted ms-1">{{ t(banner ? 'appearance.home.banner' : 'poster.label') }} ({{ t('common.optional') }})</label>
    <div class="flex gap-3">
      <!-- Preview: local file or the stored poster, never a provider URL -->
      <div v-if="!studio" :class="banner ? 'w-32 aspect-[5/2] self-start' : 'w-20 aspect-[2/3]'" class="shrink-0 rounded-md border border-border bg-bg-tertiary overflow-hidden flex items-center justify-center">
        <img v-if="previewUrl" :src="previewUrl" alt="" class="w-full h-full object-cover" />
        <Icon v-else-if="model.kind === 'tmdb' || model.kind === 'anilist' || model.kind === 'tvmaze'" name="ph:film-strip" class="text-2xl text-text-muted" aria-hidden="true" />
        <Icon v-else name="ph:image" class="text-2xl text-text-muted" aria-hidden="true" />
      </div>

      <div class="flex-1 min-w-0 space-y-2">
        <p v-if="!studio || model.kind !== 'keep'" class="text-xs text-text-secondary break-all">{{ status }}</p>
        <div class="flex flex-wrap gap-2">
          <label class="btn btn-secondary !py-1.5 !px-3 text-xs cursor-pointer">
            <Icon name="ph:upload-simple" aria-hidden="true" />
            {{ t('poster.choose') }}
            <input type="file" class="sr-only" :aria-label="t(banner ? 'appearance.home.banner' : 'poster.choose')" :accept="POSTER_ACCEPT" @change="onFile" />
          </label>
          <button
            v-if="tmdbEnabled && hasMediaIds"
            type="button"
            class="btn btn-secondary !py-1.5 !px-3 text-xs"
            @click="model = { kind: 'tmdb' }"
          >
            <Icon name="ph:film-strip" aria-hidden="true" />
            {{ t('poster.fromIds') }}
          </button>
          <button
            v-for="source in sources"
            :key="source"
            type="button"
            class="btn btn-secondary !py-1.5 !px-3 text-xs"
            :aria-expanded="activeSource === source"
            @click="selectSource(source)"
          >
            <Icon name="ph:magnifying-glass" aria-hidden="true" />
            {{ searchLabel(source) }}
          </button>
          <button
            v-if="model.kind !== 'keep' || current"
            type="button"
            class="btn btn-ghost !py-1.5 !px-3 text-xs"
            @click="reset"
          >
            {{ model.kind === 'keep' ? t('poster.remove') : t('common.cancel') }}
          </button>
        </div>
        <p v-if="fileError" class="text-xs text-error">{{ fileError }}</p>
      </div>
    </div>

    <div v-if="activeSource" class="rounded-md border border-border p-3 space-y-2">
      <p v-if="activeSource !== 'tmdb'" class="text-xs text-text-secondary">
        {{ t('poster.providerPrivacy', { source: animationNames[activeSource] }) }}
        <a v-if="activeSource === 'tvmaze'" href="https://www.tvmaze.com/" target="_blank" rel="noopener noreferrer" class="underline">TVmaze (CC BY-SA)</a>
      </p>
      <p v-if="activeSource === 'anilist'" class="text-xs text-text-muted">{{ t('poster.malHint') }}</p>
      <div class="flex gap-2">
        <input
          v-model="query"
          type="search"
          maxlength="200"
          class="input min-w-0 flex-1 !py-1.5 text-xs"
          @keydown.enter.prevent.stop="search"
          :placeholder="t('poster.searchPlaceholder')"
          :aria-label="searchLabel(activeSource)"
        />
        <button type="button" @click="search" class="btn btn-primary !py-1.5 !px-3 text-xs" :disabled="searching || !query.trim()">
          {{ t('poster.searchButton') }}
        </button>
      </div>
      <p v-if="searchError" class="text-xs text-error">{{ searchError }}</p>
      <p v-else-if="results && !results.length" class="text-xs text-text-muted">{{ t('poster.noResults') }}</p>
      <ul v-if="results?.length" class="max-h-56 overflow-y-auto divide-y divide-border">
        <li v-for="r in results" :key="`${r.kind}-${r.id}`">
          <button
            type="button"
            class="w-full text-start px-2 py-1.5 text-xs hover:bg-bg-hover rounded disabled:opacity-50"
            :disabled="!r.hasPoster"
            @click="pick(r)"
          >
            <span class="font-medium text-text-primary">{{ r.title }}</span>
            <span v-if="r.year" class="text-text-muted"> ({{ r.year }})</span>
            <span class="text-text-muted"> · {{ r.kind === 'movie' ? t('poster.movie') : t('poster.tv') }}</span>
            <span v-if="r.malId" class="text-text-muted"> · MAL #{{ r.malId }}</span>
            <span v-if="r.originalTitle" class="block text-text-muted truncate">{{ r.originalTitle }}</span>
            <span v-if="!r.hasPoster" class="block text-text-muted">{{ t(activeSource === 'tmdb' ? 'poster.noPoster' : 'poster.none') }}</span>
          </button>
        </li>
      </ul>
      <p v-if="activeSource === 'tmdb'" class="text-[11px] text-text-muted">{{ t('poster.privacy') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { POSTER_ACCEPT, POSTER_MAX_BYTES, type PosterChoice } from '~/utils/posterChoice';
import { animationNames, animationProviders, type AnimationProvider, type PosterSearchResult } from '~~/shared/utils/animation';

type Source = 'tmdb' | AnimationProvider;

const props = defineProps<{
  /** Stored poster (edit form) */
  current?: string | null;
  /** The form has a TMDb or IMDb id the server can look up */
  hasMediaIds?: boolean;
  banner?: boolean;
  studio?: boolean;
}>();
const emit = defineEmits<{ pickTmdb: [id: number] }>();
const model = defineModel<PosterChoice>({ required: true });

const { t, locale, localeProperties } = useI18n();
const { data: tmdb } = useFetch<{ enabled: boolean } & Record<AnimationProvider, boolean>>('/api/tmdb/status', { server: false });
const tmdbEnabled = computed(() => !props.banner && tmdb.value?.enabled === true);

const sources = computed<Source[]>(() => {
  if (props.banner) return [];
  const animation = animationProviders.filter(source => tmdb.value?.[source]);
  return tmdbEnabled.value ? ['tmdb', ...animation] : animation;
});
function searchLabel(source: Source) {
  return source === 'tmdb' ? t('poster.search') : t('poster.searchProvider', { source: animationNames[source] });
}

const fileUrl = ref<string | null>(null);
const fileError = ref<string | null>(null);
watch(
  model,
  (choice) => {
    if (fileUrl.value) URL.revokeObjectURL(fileUrl.value);
    fileUrl.value = choice.kind === 'file' ? URL.createObjectURL(choice.file) : null;
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  if (fileUrl.value) URL.revokeObjectURL(fileUrl.value);
});

const previewUrl = computed(() => {
  if (model.value.kind === 'file') return fileUrl.value;
  if (model.value.kind === 'keep' && props.current) return `/uploads/${props.current}`;
  return null;
});

const status = computed(() => {
  switch (model.value.kind) {
    case 'file':
      return model.value.file.name;
    case 'anilist':
    case 'tvmaze':
      return animationNames[model.value.kind] + ' · ' + model.value.label;
    case 'tmdb':
      return model.value.label ? t('poster.fromTmdbTitle', { title: model.value.label }) : t('poster.fromTmdbIds');
    case 'remove':
      return t('poster.willRemove');
    default:
      if (props.banner) return t('poster.bannerHint');
      return props.current ? t('poster.current') : t('poster.none');
  }
});

defineExpose({ previewUrl });

function onFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  fileError.value = null;
  if (!file) return;
  if (!POSTER_ACCEPT.split(',').includes(file.type)) {
    fileError.value = t('poster.badType');
    return;
  }
  if (file.size > POSTER_MAX_BYTES) {
    fileError.value = t('poster.tooLarge');
    return;
  }
  model.value = { kind: 'file', file };
}

function reset() {
  fileError.value = null;
  model.value = model.value.kind === 'keep' && props.current ? { kind: 'remove' } : { kind: 'keep' };
}

const activeSource = ref<Source | null>(null);
const query = ref('');
const searching = ref(false);
const searchError = ref<string | null>(null);
const results = ref<PosterSearchResult[] | null>(null);
let searchId = 0;

function selectSource(source: Source) {
  searchId++;
  activeSource.value = activeSource.value === source ? null : source;
  query.value = '';
  results.value = null;
  searchError.value = null;
  searching.value = false;
}

async function search() {
  const source = activeSource.value;
  const q = query.value.trim();
  if (!source || !q || searching.value) return;
  const current = ++searchId;
  searching.value = true;
  searchError.value = null;
  results.value = null;
  try {
    const language = (localeProperties.value.language as string | undefined) ?? locale.value;
    const matches = source === 'tmdb'
      ? await $fetch<PosterSearchResult[]>('/api/tmdb/search', {
          query: { q, language: /^[a-z]{2}(-[A-Z]{2})?$/.test(language) ? language : 'en-US' },
        })
      : await $fetch<PosterSearchResult[]>('/api/animation/search', { method: 'POST', body: { source, q } });
    if (current === searchId) results.value = matches;
  } catch {
    if (current === searchId) searchError.value = source === 'tmdb'
      ? t('poster.searchFailed')
      : t('poster.providerFailed', { source: animationNames[source] });
  } finally {
    if (current === searchId) searching.value = false;
  }
}

function pick(r: PosterSearchResult) {
  const source = activeSource.value;
  if (!source) return;
  const label = r.year ? `${r.title} (${r.year})` : r.title;
  if (source === 'tmdb') {
    model.value = { kind: 'tmdb', tmdbId: r.id, mediaKind: r.kind, label };
    emit('pickTmdb', r.id);
  } else {
    model.value = { kind: source, providerId: r.id, label };
  }
  selectSource(source);
}
</script>
