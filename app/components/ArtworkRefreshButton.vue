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
          <img :src="previewUrl" alt="" :class="previewClass" class="rounded object-cover border border-border" />
        </div>
      </div>
      <p class="text-text-muted">{{ current ? t('poster.refreshReplace') : t('poster.refreshFill') }}</p>
      <p v-if="preview.enrichmentHeld" class="text-text-muted">{{ t('poster.refreshResume') }}</p>
      <div class="flex flex-wrap gap-2 pt-1">
        <button type="button" class="btn btn-primary !py-1.5 !px-3 text-xs" :disabled="loading || locked" @click="confirm">
          <Icon :name="loading ? 'ph:circle-notch' : 'ph:check-bold'" :class="{ 'animate-spin': loading }" />
          {{ t('poster.refreshConfirm') }}
        </button>
        <button type="button" class="btn btn-secondary !py-1.5 !px-3 text-xs" :disabled="loading || locked" @click="preview = null">
          {{ t('common.cancel') }}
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
const error = ref<string | null>(null);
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
  } catch {
    error.value = t('poster.refreshUnavailable');
  } finally {
    loading.value = false;
  }
}

async function confirm() {
  if (!preview.value || loading.value || props.locked) return;
  loading.value = true;
  emit('applying', true);
  error.value = null;
  try {
    const result = await $fetch<Record<ArtworkKind, string>>(`/api/torrents/${props.infoHash}/${props.kind}/refresh`, {
      method: 'POST',
      body: { token: preview.value.token },
    });
    emit('refreshed', result[props.kind]);
    preview.value = null;
  } catch {
    error.value = t('poster.refreshUnavailable');
  } finally {
    emit('applying', false);
    loading.value = false;
  }
}
</script>
