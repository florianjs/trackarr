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
            <Icon name="ph:upload-simple-bold" class="text-text-muted" />
            <h3
              class="text-xs font-bold text-text-primary"
            >
              {{ t('upload.title') }}
            </h3>
          </div>
          <NuxtLink
            to="/upload/assistant"
            class="ms-auto me-3 text-xs text-text-muted hover:text-text-primary underline underline-offset-2"
            @click="close"
          >
            {{ t('assistant.entry') }}
          </NuxtLink>
          <button
            class="text-text-muted hover:text-white transition-colors"
            :aria-label="t('common.close')"
            @click="close"
          >
            <Icon name="ph:x-bold" />
          </button>
        </div>

        <!-- Body -->
        <div class="p-6">
          <!-- File Input -->
          <div v-if="!result" class="space-y-6">
            <div
              class="border border-dashed border-border rounded p-10 text-center hover:border-white/30 hover:bg-white/[0.02] transition-all cursor-pointer group"
              :class="{ 'border-success/50 bg-success/5': selectedFile }"
              @click="triggerFileInput"
              @drop.prevent="handleDrop"
              @dragover.prevent
            >
              <input
                ref="fileInput"
                type="file"
                accept=".torrent"
                class="hidden"
                @change="handleFileSelect"
              />
              <div v-if="!selectedFile" class="flex flex-col items-center">
                <div
                  class="w-12 h-12 rounded-full bg-bg-tertiary flex items-center justify-center mb-4 border border-border group-hover:scale-110 transition-transform"
                >
                  <Icon
                    name="ph:file-arrow-up"
                    class="text-2xl text-text-muted"
                  />
                </div>
                <p
                  class="text-xs font-bold text-text-secondary"
                >
                  {{ t('upload.dropFile') }}
                </p>
                <p class="text-xs text-text-muted mt-1 font-mono">
                  {{ t('upload.orBrowse') }}
                </p>
              </div>
              <div v-else class="flex flex-col items-center">
                <div
                  class="w-12 h-12 rounded-full bg-success/10 flex items-center justify-center mb-4 border border-success/30"
                >
                  <Icon
                    name="ph:check-circle-bold"
                    class="text-2xl text-success"
                  />
                </div>
                <p
                  class="text-xs font-bold text-text-primary truncate max-w-full px-4"
                >
                  {{ selectedFile.name }}
                </p>
                <p class="text-xs text-text-muted mt-1 font-mono">
                  {{ formatSize(selectedFile.size) }}
                </p>
              </div>
            </div>

            <!-- Personal announce URL (#42) -->
            <div class="space-y-2">
              <label
                class="text-xs font-medium text-text-muted ms-1"
                >{{ t('upload.announceUrlLabel') }}</label
              >
              <div class="flex gap-2">
                <input
                  :value="announceUrl ?? t('common.loading')"
                  type="text"
                  readonly
                  class="input w-full !py-2 text-xs font-mono"
                  :aria-label="t('upload.announceUrl')"
                  @focus="($event.target as HTMLInputElement).select()"
                />
                <button
                  type="button"
                  class="btn btn-secondary !py-2 !px-3 text-xs shrink-0"
                  :disabled="!announceUrl"
                  :title="announceCopied ? t('common.copied') : t('upload.copyAnnounce')"
                  @click="copyAnnounce"
                >
                  <Icon :name="announceCopied ? 'ph:check-bold' : 'ph:copy-bold'" />
                </button>
              </div>
              <p class="text-xs text-text-muted ms-1">
                {{ t('upload.announceHint') }}
              </p>
            </div>

            <!-- Custom name (#42) -->
            <div class="space-y-2">
              <label
                class="text-xs font-medium text-text-muted ms-1"
                >{{ t('upload.displayName') }}</label
              >
              <input
                v-model="customName"
                type="text"
                maxlength="255"
                class="input w-full !py-2 text-xs"
                :placeholder="t('upload.displayNamePlaceholder')"
              />
            </div>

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
                <option value="">{{ t('upload.selectCategory') }}</option>
                <option v-for="cat in getFlattenedCategories(categories)" :key="cat.id" :value="cat.id">
                  {{ cat.name }}
                </option>
              </select>
            </div>

            <MediaIdsFields v-model="mediaIds" />

            <PosterField
              v-model="poster"
              :has-media-ids="Boolean(mediaIds.imdbId.trim() || mediaIds.tmdbId.trim())"
              @pick-tmdb="(id) => { if (!mediaIds.tmdbId.trim()) mediaIds.tmdbId = String(id) }"
            />
            <PosterField banner v-model="banner" />

            <!-- Description -->
            <DescriptionEditor ref="descriptionEditor" v-model="description" />

            <button
              class="btn btn-primary w-full !py-2.5 flex items-center justify-center gap-2 font-bold text-xs"
              :disabled="!selectedFile || isUploading"
              @click="upload"
            >
              <Icon
                v-if="isUploading"
                name="ph:circle-notch"
                class="animate-spin"
              />
              <Icon v-else name="ph:rocket-launch-bold" />
              <span>{{
                isUploading ? t('upload.processing') : t('upload.submit')
              }}</span>
            </button>
          </div>

          <!-- Success Result -->
          <div v-else class="space-y-6">
            <div
              class="bg-success/5 border border-success/20 rounded p-4 flex items-start gap-3"
            >
              <Icon
                name="ph:check-circle-fill"
                class="text-success text-xl shrink-0 mt-0.5"
              />
              <div>
                <p
                  class="text-xs font-bold text-success"
                >
                  {{ result.message }}
                </p>
                <p class="text-xs text-text-muted mt-1 font-mono">
                  {{ t('upload.successHint') }}
                </p>
                <p v-if="posterError" class="text-xs text-error mt-1">{{ posterError }}</p>
              </div>
            </div>

            <div
              class="space-y-3 bg-bg-tertiary/30 p-4 rounded border border-border"
            >
              <div class="flex justify-between items-center">
                <span
                  class="text-xs font-medium text-text-muted"
                  >{{ t('common.name') }}</span
                >
                <span
                  class="text-xs font-medium text-text-primary truncate ms-4"
                  >{{ result.data.name }}</span
                >
              </div>
              <div class="flex justify-between items-center">
                <span
                  class="text-xs font-medium text-text-muted"
                  >{{ t('torrents.table.hash') }}</span
                >
                <code
                  class="text-xs text-text-secondary font-mono bg-bg-primary px-1.5 py-0.5 rounded border border-border"
                  >{{ result.data.infoHash.slice(0, 12) }}...</code
                >
              </div>
              <div class="flex justify-between items-center">
                <span
                  class="text-xs font-medium text-text-muted"
                  >{{ t('common.size') }}</span
                >
                <span class="text-xs font-mono text-text-primary">{{
                  formatSize(result.data.size)
                }}</span>
              </div>
            </div>

            <div class="flex gap-2">
              <button
                class="btn btn-secondary flex-1 text-xs font-medium"
                @click="close"
              >
                {{ t('common.close') }}
              </button>
              <button
                class="btn btn-primary flex-1 text-xs font-medium"
                @click="navigateTo(`/torrents/${result.data.infoHash}`)"
              >
                {{ t('upload.viewDetails') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { applyPosterChoice, type PosterChoice } from '~/utils/posterChoice';
const { t } = useI18n();

interface TorrentResult {
  success: boolean;
  message: string;
  data: {
    id: string;
    infoHash: string;
    name: string;
    size: number;
    magnetLink: string;
  };
}

const props = defineProps<{
  isOpen: boolean;
}>();

const emit = defineEmits<{
  close: [];
  uploaded: [];
}>();

const fileInput = ref<HTMLInputElement | null>(null);
const descriptionEditor = ref<{ showEditor: () => void } | null>(null);
const selectedFile = ref<File | null>(null);
const selectedCategoryId = ref('');
const description = ref('');
const isUploading = ref(false);
const result = ref<TorrentResult | null>(null);
const error = ref<string | null>(null);
const copied = ref(false);
const customName = ref('');
const mediaIds = ref({ imdbId: '', tmdbId: '', tvdbId: '' });
const banner = ref<PosterChoice>({ kind: 'keep' });
const poster = ref<PosterChoice>({ kind: 'keep' });
const posterError = ref<string | null>(null);
const announceUrl = ref<string | null>(null);
const announceCopied = ref(false);
const config = useRuntimeConfig();

// Passkey is not in the client session: fetch it when the modal opens
watch(
  () => props.isOpen,
  async (open) => {
    if (!open || announceUrl.value) return;
    try {
      const { passkey } = await $fetch<{ passkey: string }>('/api/auth/passkey');
      const url = new URL(config.public.trackerHttpUrl as string);
      url.searchParams.set('passkey', passkey);
      announceUrl.value = url.toString();
    } catch {
      announceUrl.value = null;
    }
  },
  { immediate: true }
);

async function copyAnnounce() {
  if (!announceUrl.value) return;
  try {
    await navigator.clipboard.writeText(announceUrl.value);
    announceCopied.value = true;
    setTimeout(() => (announceCopied.value = false), 2000);
  } catch {
    error.value = t('upload.copyFailed');
  }
}

interface CategoryNode {
  id: string;
  name: string;
  subcategories?: CategoryNode[];
}
const { data: sharedCategories } = await useSharedFetch<CategoryNode[]>('/api/categories');
const categories = computed(() => sharedCategories.value ?? []);

function getFlattenedCategories(
  categories: Array<{ id: string; name: string; subcategories?: any[] }>,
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
  emit('close');
  // Reset state after animation
  setTimeout(reset, 200);
}

function reset() {
  selectedFile.value = null;
  selectedCategoryId.value = '';
  description.value = '';
  customName.value = '';
  mediaIds.value = { imdbId: '', tmdbId: '', tvdbId: '' };
  poster.value = { kind: 'keep' };
  banner.value = { kind: 'keep' };
  posterError.value = null;
  descriptionEditor.value?.showEditor();
  result.value = null;
  error.value = null;
  copied.value = false;
}


function triggerFileInput() {
  fileInput.value?.click();
}

function handleFileSelect(e: Event) {
  const target = e.target as HTMLInputElement;
  const file = target.files?.[0];
  if (file && file.name.endsWith('.torrent')) {
    selectedFile.value = file;
    error.value = null;
  } else {
    error.value = t('upload.selectTorrentFile');
  }
}

function handleDrop(e: DragEvent) {
  const file = e.dataTransfer?.files?.[0];
  if (file && file.name.endsWith('.torrent')) {
    selectedFile.value = file;
    error.value = null;
  } else {
    error.value = t('upload.dropTorrentFile');
  }
}

async function upload() {
  if (!selectedFile.value) return;

  isUploading.value = true;
  error.value = null;
  // Snapshot: the modal could be reset while the request runs
  const posterChoice = poster.value;
  const bannerChoice = banner.value;

  try {
    const formData = new FormData();
    formData.append('torrent', selectedFile.value);
    if (selectedCategoryId.value) {
      formData.append('categoryId', selectedCategoryId.value);
    }
    if (description.value) {
      formData.append('description', description.value);
    }
    if (customName.value.trim()) {
      formData.append('name', customName.value.trim());
    }
    for (const [key, value] of Object.entries(mediaIds.value)) {
      if (value.trim()) formData.append(key, value.trim());
    }

    const response = await $fetch<TorrentResult>('/api/torrents', {
      method: 'POST',
      body: formData,
    });

    // The torrent exists from here: a poster failure is only reported
    posterError.value = null;
    if (posterChoice.kind !== 'keep') {
      await applyPosterChoice(response.data.infoHash, posterChoice).catch((err: { data?: { message?: string } }) => {
        posterError.value = t('poster.saveFailed', { reason: err.data?.message ?? '' });
      });
    }

    await applyPosterChoice(response.data.infoHash, bannerChoice, 'banner').catch(() => {
      posterError.value = [posterError.value, t('appearance.home.bannerFailed')].filter(Boolean).join(' ');
    });
    result.value = response;
    emit('uploaded');
  } catch (err: unknown) {
    const fetchError = err as { data?: { message?: string }; message?: string };
    error.value =
      fetchError.data?.message || fetchError.message || t('upload.failed');
  } finally {
    isUploading.value = false;
  }
}

async function copyMagnet() {
  if (!result.value?.data.magnetLink) return;

  try {
    await navigator.clipboard.writeText(result.value.data.magnetLink);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 2000);
  } catch {
    error.value = t('upload.copyFailed');
  }
}

function formatSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}
</script>

