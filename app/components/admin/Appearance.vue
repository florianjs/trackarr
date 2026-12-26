<template>
  <div class="space-y-6">
    <AdminAppearanceProfiles v-if="current === 'profiles'" />
    <div v-else class="card">
      <div class="card-header">
        <p class="text-sm text-text-secondary">{{ t('appearance.previewHint') }}</p>
        <div class="flex items-center gap-2">
          <span v-if="dirty" class="text-xs text-leech">{{ t('appearance.unsaved') }}</span>
          <button type="button" class="btn btn-secondary" :disabled="!dirty || saving" @click="discard">
            {{ t('appearance.discard') }}
          </button>
          <button type="button" class="btn btn-primary" :disabled="!dirty || saving" @click="save">
            <Icon :name="saving ? 'ph:circle-notch' : 'ph:floppy-disk'" :class="{ 'animate-spin': saving }" />
            {{ t('common.save') }}
          </button>
        </div>
      </div>
      <!-- Locked while saving: the response replaces the draft -->
      <div class="card-body transition-opacity" :class="{ 'opacity-60': saving }" :inert="saving">
        <AdminAppearanceTheme v-if="current === 'theme'" v-model="draft" />
        <AdminAppearanceTypography v-else-if="current === 'typography'" v-model="draft" />
        <AdminEditorGate v-else-if="current === 'layout'">
          <AdminAppearanceLayout v-model="draft" />
        </AdminEditorGate>
        <AdminAppearanceImages v-else-if="current === 'images'" :appearance="saved" @uploaded="onImage" />
        <AdminAppearanceLogin v-else-if="current === 'login'" v-model="draft" />
        <AdminAppearanceTexts v-else-if="current === 'texts'" v-model="draft" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useNotificationStore } from '~/stores/notifications';
import type { Appearance } from '~~/shared/utils/appearance';
import { siteLayoutSchema } from '~~/shared/utils/siteLayout';

const { t } = useI18n();
const notifications = useNotificationStore();
const appearance = useAppearance();

const { selected: current } = useAdminNavigation();

// What the server holds, and the edited copy previewed on the whole site
const saved = ref<Appearance>(copyAppearance(appearance.value));
const draft = ref<Appearance>(copyAppearance(appearance.value));
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(saved.value));

watch(draft, (value) => (appearance.value = copyAppearance(value)), { deep: true });

// Leaving without saving drops the preview
onBeforeUnmount(() => {
  appearance.value = copyAppearance(saved.value);
});

function discard() {
  draft.value = copyAppearance(saved.value);
}

const saving = ref(false);
async function save() {
  if (!siteLayoutSchema.safeParse(draft.value.layout).success) {
    notifications.error(t('appearance.saveFailed'), t('appearance.layout.invalid'));
    return;
  }
  saving.value = true;
  const textsChanged = JSON.stringify(draft.value.texts) !== JSON.stringify(saved.value.texts);
  try {
    const result = await $fetch<Appearance>('/api/admin/appearance', { method: 'PUT', body: draft.value });
    saved.value = result;
    draft.value = copyAppearance(result);
    notifications.success(t('appearance.saved'));
    // Removed text overrides stay merged in vue-i18n until the app reloads
    if (textsChanged) reloadNuxtApp({ force: true });
  } catch (error) {
    const message = (error as { data?: { message?: string } }).data?.message;
    notifications.error(t('appearance.saveFailed'), message);
  } finally {
    saving.value = false;
  }
}

// Images are stored on upload: update both copies, keep other edits pending
function onImage(next: Appearance) {
  saved.value = { ...saved.value, login: { ...saved.value.login, image: next.login.image }, images: next.images };
  draft.value = { ...draft.value, login: { ...draft.value.login, image: next.login.image }, images: next.images };
}
</script>
