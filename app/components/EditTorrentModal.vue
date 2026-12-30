<template>
  <Teleport to="body">
    <div
      v-if="isOpen"
      class="fixed inset-0 z-50 flex overflow-y-auto p-4 bg-scrim/60 backdrop-blur-sm"
      @click.self="close"
    >
      <div
        class="bg-bg-secondary border border-border rounded shadow-2xl w-full max-w-md m-auto overflow-hidden"
      >
        <!-- Header -->
        <div
          class="flex items-center justify-between px-4 py-3 border-b border-border bg-bg-tertiary/50"
        >
          <div class="flex items-center gap-2">
            <Icon name="ph:pencil-simple-bold" class="text-text-muted" />
            <h3
              class="text-xs font-bold text-text-primary"
            >
              {{ t('edit.title') }}
            </h3>
          </div>
          <button
            class="text-text-muted hover:text-white transition-colors"
            :aria-label="t('common.close')"
            :disabled="isSaving || artworkApplying > 0"
            @click="close"
          >
            <Icon name="ph:x-bold" />
          </button>
        </div>

        <!-- Body -->
        <div class="p-6 space-y-6">
          <!-- Torrent Name -->
          <div class="space-y-2">
            <label
              class="text-xs font-medium text-text-muted ms-1"
              >{{ t('edit.torrentName') }}</label
            >
            <input
              v-model="name"
              type="text"
              maxlength="255"
              class="input w-full !py-2 text-xs font-medium"
            />
          </div>

          <MediaIdsFields v-model="mediaIds" />

          <PosterField
            v-model="poster"
            :current="currentPoster"
            :has-media-ids="Boolean(mediaIds.imdbId.trim() || mediaIds.tmdbId.trim())"
            @pick-tmdb="(id) => { if (!mediaIds.tmdbId.trim()) mediaIds.tmdbId = String(id) }"
          />
          <ArtworkRefreshButton
            v-show="artworkRefreshAvailable || artworkApplying > 0"
            :info-hash="torrent.infoHash" kind="poster" :current="currentPoster"
            :locked="isSaving || artworkApplying > 0" @refreshed="onPosterRefreshed" @applying="setArtworkApplying"
          />
          <PosterField banner v-model="banner" :current="currentBanner" />
          <ArtworkRefreshButton
            v-show="artworkRefreshAvailable || artworkApplying > 0"
            :info-hash="torrent.infoHash" kind="banner" :current="currentBanner"
            :locked="isSaving || artworkApplying > 0" @refreshed="onBannerRefreshed" @applying="setArtworkApplying"
          />

          <!-- Category Select -->
          <div class="space-y-2">
            <label
              class="text-xs font-medium text-text-muted ms-1"
              >{{ t('common.category') }}</label
            >
            <select
              v-model="selectedCategoryId"
              class="input w-full !py-2 text-xs font-bold"
            >
              <option value="">{{ t('edit.noCategory') }}</option>
              <option
                v-for="cat in getFlattenedCategories(categories || [])"
                :key="cat.id"
                :value="cat.id"
              >
                {{ cat.name }}
              </option>
            </select>
          </div>

          <!-- Download restriction -->
          <div class="space-y-2">
            <label class="text-xs font-medium text-text-muted ms-1">{{ t('edit.downloadRoles') }}</label>
            <p class="text-xs text-text-muted">{{ t('edit.downloadRolesHint') }}</p>
            <div v-if="roles?.length" class="flex flex-wrap gap-x-4 gap-y-2 pt-1">
              <label
                v-for="role in roles"
                :key="role.id"
                class="inline-flex items-center gap-1.5 text-xs cursor-pointer"
              >
                <input v-model="downloadRoleIds" type="checkbox" :value="role.id" />
                <span>{{ role.name }}</span>
              </label>
            </div>
          </div>

          <!-- Description -->
          <DescriptionEditor ref="descriptionEditor" v-model="description" />

          <!-- Error Message -->
          <div
            v-if="error"
            class="bg-error/10 border border-error/20 rounded p-3 flex items-start gap-2"
          >
            <Icon
              name="ph:warning-circle-fill"
              class="text-error text-lg shrink-0 mt-0.5"
            />
            <p class="text-xs text-error">{{ error }}</p>
          </div>

          <!-- Actions -->
          <div class="flex gap-2">
            <button
              class="btn btn-secondary flex-1 text-xs font-medium"
              :disabled="isSaving || artworkApplying > 0"
              @click="close"
            >
              {{ t('common.cancel') }}
            </button>
            <button
              class="btn btn-primary flex-1 text-xs font-medium flex items-center justify-center gap-2"
              :disabled="isSaving || artworkApplying > 0"
              @click="save"
            >
              <Icon
                v-if="isSaving"
                name="ph:circle-notch"
                class="animate-spin"
              />
              <span>{{ isSaving ? t('common.saving') : t('common.saveChanges') }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { applyPosterChoice, type PosterChoice } from '~/utils/posterChoice';
const { t } = useI18n();

interface Category {
  id: string;
  name: string;
  subcategories?: Category[];
}

interface TorrentData {
  infoHash: string;
  name: string;
  description: string | null;
  categoryId: string | null;
  imdbId: string | null;
  tmdbId: number | null;
  tvdbId: number | null;
  poster: string | null;
  banner: string | null;
  downloadRoleIds?: string[];
}

interface Role {
  id: string;
  name: string;
  color: string;
}

const props = defineProps<{
  isOpen: boolean;
  torrent: TorrentData;
}>();

const emit = defineEmits<{
  close: [];
  saved: [];
}>();

const descriptionEditor = ref<{ showEditor: () => void } | null>(null);
const selectedCategoryId = ref('');
const name = ref('');
const mediaIds = ref({ imdbId: '', tmdbId: '', tvdbId: '' });
const banner = ref<PosterChoice>({ kind: 'keep' });
const poster = ref<PosterChoice>({ kind: 'keep' });
const currentPoster = ref<string | null>(null);
const currentBanner = ref<string | null>(null);
const downloadRoleIds = ref<string[]>([]);
const initialDownloadRoleIds = ref<string[]>([]);

function loadForm(torrent: TorrentData) {
  selectedCategoryId.value = torrent.categoryId || '';
  description.value = torrent.description || '';
  name.value = torrent.name;
  mediaIds.value = {
    imdbId: torrent.imdbId ?? '',
    tmdbId: torrent.tmdbId?.toString() ?? '',
    tvdbId: torrent.tvdbId?.toString() ?? '',
  };
  downloadRoleIds.value = [...new Set(torrent.downloadRoleIds ?? [])];
  initialDownloadRoleIds.value = [...downloadRoleIds.value];
  currentPoster.value = torrent.poster;
  currentBanner.value = torrent.banner;
}
const description = ref('');
const isSaving = ref(false);
const artworkApplying = ref(0);
const error = ref<string | null>(null);

const { data: categories } = await useSharedFetch<Category[]>('/api/categories');
const roles = ref<Role[]>([]);
const requestFetch = useRequestFetch();
let rolesLoaded = false;
async function loadRoles() {
  if (rolesLoaded) return;
  roles.value = await requestFetch<Role[]>('/api/roles');
  rolesLoaded = true;
}
const { data: tmdbStatus } = await useSharedFetch<{ enabled: boolean }>('/api/tmdb/status', { server: false });
const artworkRefreshAvailable = computed(() => Boolean(props.torrent.tmdbId && tmdbStatus.value?.enabled));
let artworkRefreshed = false;

// Initialize form data when torrent prop changes
watch(
  () => props.torrent,
  (torrent) => {
    if (torrent) loadForm(torrent);
  },
  { immediate: true }
);

// Reset form when modal opens
watch(
  () => props.isOpen,
  async (isOpen) => {
    if (!isOpen || !props.torrent) return;
    loadForm(props.torrent);
    // Only on opening: the reload after a failed poster keeps the choice
    poster.value = { kind: 'keep' };
    banner.value = { kind: 'keep' };
    descriptionEditor.value?.showEditor();
    error.value = null;
    try {
      await loadRoles();
    } catch {
      // The edit form remains usable if the optional role picker is unavailable.
    }
  },
  { immediate: true }
);

function sameRoleSelection(left: string[], right: string[]) {
  return left.length === right.length && left.every((id) => right.includes(id));
}

function getFlattenedCategories(
  categories: Category[],
  prefix = ''
): Array<{ id: string; name: string }> {
  let result: Array<{ id: string; name: string }> = [];

  for (const category of categories) {
    result.push({ id: category.id, name: prefix + category.name });

    if (category.subcategories) {
      result = result.concat(
        getFlattenedCategories(category.subcategories, prefix + category.name + ' / ')
      );
    }
  }

  return result;
}

function close() {
  if (isSaving.value || artworkApplying.value > 0) return;
  finishClose();
}

function finishClose() {
  if (artworkRefreshed) {
    artworkRefreshed = false;
    emit('saved');
  }
  emit('close');
}

function setArtworkApplying(active: boolean) {
  artworkApplying.value = Math.max(0, artworkApplying.value + (active ? 1 : -1));
}

function onPosterRefreshed(name: string) {
  currentPoster.value = name;
  poster.value = { kind: 'keep' };
  artworkRefreshed = true;
}

function onBannerRefreshed(name: string) {
  currentBanner.value = name;
  banner.value = { kind: 'keep' };
  artworkRefreshed = true;
}

async function save() {
  if (isSaving.value || artworkApplying.value > 0) return;
  isSaving.value = true;
  error.value = null;
  const posterChoice = poster.value;
  const bannerChoice = banner.value;
  const downloadRolesChanged = !sameRoleSelection(downloadRoleIds.value, initialDownloadRoleIds.value);

  try {
    if (downloadRolesChanged) {
      // Refresh role options without replacing the member's current selection.
      // The API validates again under the role-rule lock before committing.
      roles.value = await requestFetch<Role[]>('/api/roles');
      rolesLoaded = true;
    }
    await fetch(`/api/torrents/${props.torrent.infoHash}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: name.value.trim() || undefined,
        description: description.value,
        categoryId: selectedCategoryId.value || null,
        ...(downloadRolesChanged && { downloadRoleIds: [...downloadRoleIds.value] }),
        ...mediaIds.value,
      }),
    }).then(async (res) => {
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || t('edit.saveFailed'));
      }
      return res.json();
    });
    // After the PATCH: a TMDB lookup uses the ids just saved
    const posterFailure = await applyPosterChoice(props.torrent.infoHash, posterChoice).then(
      () => null,
      (err: { data?: { message?: string } }) => t('poster.saveFailed', { reason: err.data?.message ?? '' })
    );
    const bannerFailure = await applyPosterChoice(props.torrent.infoHash, bannerChoice, 'banner').then(
      () => null,
      () => t('appearance.home.bannerFailed')
    );
    if (!posterFailure) poster.value = { kind: 'keep' };
    if (!bannerFailure) banner.value = { kind: 'keep' };
    const failed = [posterFailure, bannerFailure].filter(Boolean).join(' ');
    artworkRefreshed = false;
    emit('saved');
    if (failed) {
      // Stay open so the poster can be retried
      error.value = failed;
      return;
    }
    finishClose();
  } catch (err: unknown) {
    const fetchError = err as { message?: string };
    error.value = fetchError.message || t('edit.saveFailed');
  } finally {
    isSaving.value = false;
  }
}
</script>

