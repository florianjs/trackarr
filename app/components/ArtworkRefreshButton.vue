<template>
  <div class="mt-2">
    <button
      v-if="!preview"
      type="button"
      class="btn btn-ghost !py-1.5 !px-3 text-xs"
      :disabled="loading || locked"
      @click="inspect"
    >
      <Icon :name="loading ? 'ph:circle-notch' : 'ph:arrows-clockwise'" :class="{ 'animate-spin': loading }" />
      {{ t('poster.refreshPreview') }}
    </button>

    <div v-else class="rounded-md border border-border bg-bg-tertiary/40 p-3 space-y-2 text-xs">
      <p class="font-medium text-text-primary">{{ t('poster.refreshSource', { source: providerName, title: preview.title }) }}</p>
      <div class="flex gap-3">
        <div v-if="current" class="space-y-1">
          <p class="text-text-muted">{{ t('poster.refreshCurrent') }}</p>
          <img :src="`/uploads/${current}`" alt="" :class="previewClass" class="rounded object-cover border border-border" />
        </div>
        <div class="space-y-1">
          <p class="text-text-muted">{{ t('poster.refreshProposed') }}</p>
          <img
            :key="previewUrl"
            :src="previewUrl"
            alt=""
            :class="previewClass"
            class="rounded object-cover border border-border"
            @load="markPreviewImage($event, true)"
            @error="markPreviewImage($event, false)"
          />
        </div>
      </div>
      <p class="text-text-muted">{{ current ? t('poster.refreshReplace') : t('poster.refreshFill') }}</p>
      <p v-if="preview.enrichmentHeld" class="text-text-muted">{{ t('poster.refreshResume') }}</p>
      <div class="flex flex-wrap gap-2 pt-1">
        <button type="button" class="btn btn-primary !py-1.5 !px-3 text-xs" :disabled="loading || locked || !previewImageLoaded" @click="confirm">
          <Icon :name="loading ? 'ph:circle-notch' : 'ph:check-bold'" :class="{ 'animate-spin': loading }" />
          {{ t('poster.refreshConfirm') }}
        </button>
        <button type="button" class="btn btn-secondary !py-1.5 !px-3 text-xs" :disabled="loading || locked" @click="resetPreview">
          {{ t('common.cancel') }}
        </button>
        <button v-if="previewImageFailed" type="button" class="btn btn-secondary !py-1.5 !px-3 text-xs" :disabled="loading || locked" @click="retryPreview">
          {{ t('torrents.list.retry') }}
        </button>
      </div>
    </div>

    <p v-if="error" class="mt-2 text-xs text-error">{{ error }}</p>
  </div>
</template>

<script setup lang="ts">
type ArtworkKind = 'poster' | 'banner';
type Preview = {
  source: 'tmdb';
  title: string;
  current: string | null;
  enrichmentHeld: boolean;
  expiresAt: number;
  token: string;
};

const props = withDefaults(defineProps<{
  infoHash: string;
  kind: ArtworkKind;
  current: string | null;
  locked?: boolean;
}>(), { locked: false });
const emit = defineEmits<{ refreshed: [name: string]; applying: [active: boolean] }>();
const { t } = useI18n();
const preview = ref<Preview | null>(null);
const loading = ref(false);
const applying = ref(false);
const error = ref<string | null>(null);
const previewImageLoaded = ref(false);
const previewImageFailed = ref(false);
const previewUrl = computed(() => {
  if (!preview.value) return '';
  return `/api/torrents/${props.infoHash}/${props.kind}/preview-image?token=${encodeURIComponent(preview.value.token)}`;
});
const previewClass = computed(() => props.kind === 'banner' ? 'h-16 w-28' : 'h-20 w-14');
const providerName = computed(() => preview.value?.source === 'tmdb' ? 'TMDb' : preview.value?.source ?? '');

async function inspect() {
  if (props.locked) return;
  loading.value = true;
  error.value = null;
  try {
    preview.value = await $fetch<Preview>(`/api/torrents/${props.infoHash}/${props.kind}/preview`);
    previewImageLoaded.value = false;
    previewImageFailed.value = false;
  } catch {
    error.value = t('poster.refreshUnavailable');
  } finally {
    loading.value = false;
  }
}

async function confirm() {
  if (!preview.value || loading.value || props.locked || !previewImageLoaded.value) return;
  loading.value = true;
  setApplying(true);
  error.value = null;
  try {
    const result = await $fetch<Record<ArtworkKind, string>>(`/api/torrents/${props.infoHash}/${props.kind}/refresh`, {
      method: 'POST',
      body: { token: preview.value.token },
    });
    emit('refreshed', result[props.kind]);
    resetPreview();
  } catch (failure) {
    if ((failure as { statusCode?: number }).statusCode === 409) resetPreview();
    error.value = t('poster.refreshUnavailable');
  } finally {
    setApplying(false);
    loading.value = false;
  }
}

async function retryPreview() {
  if (loading.value || props.locked) return;
  resetPreview();
  await inspect();
}

function resetPreview() {
  preview.value = null;
  previewImageLoaded.value = false;
  previewImageFailed.value = false;
}

function markPreviewImage(event: Event, loaded: boolean) {
  const image = event.currentTarget as HTMLImageElement;
  if (image.getAttribute('src') !== previewUrl.value) return;
  previewImageLoaded.value = loaded;
  previewImageFailed.value = !loaded;
  if (!loaded) error.value = t('poster.refreshUnavailable');
}

function setApplying(active: boolean) {
  if (applying.value === active) return;
  applying.value = active;
  emit('applying', active);
}

onBeforeUnmount(() => setApplying(false));
</script>
