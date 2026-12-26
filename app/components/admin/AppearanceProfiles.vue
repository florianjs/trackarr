<template>
  <div class="space-y-1">
    <SettingsGroup :label="t('appearance.profiles.title')" :description="t('appearance.profiles.hint')">
      <div v-if="settings" class="space-y-3">
        <label v-for="type in cosmeticVisibilityKeys" :key="type" class="flex items-center justify-between gap-4 text-sm">
          <span>{{ label(type) }}</span>
          <span class="flex items-center gap-3 text-xs text-text-muted">
            <ToggleSwitch
              v-model="draft[type]"
              :aria-label="label(type)"
              :disabled="saving"
            />
            {{ t(draft[type] ? 'common.enabled' : 'common.disabled') }}
          </span>
        </label>
        <div class="flex items-center gap-3 pt-1">
          <button type="button" class="btn btn-primary !py-2 text-xs" :disabled="saving || unchanged" @click="save">
            {{ saving ? t('common.loading') : t('common.save') }}
          </button>
          <span v-if="message" role="status" class="text-xs" :class="message.ok ? 'text-success' : 'text-error'">{{ message.text }}</span>
        </div>
      </div>
      <span v-else-if="error" role="alert" class="text-xs text-error">{{ t('common.error') }}</span>
      <span v-else class="text-xs text-text-muted">{{ t('common.loading') }}</span>
    </SettingsGroup>
  </div>
</template>

<script setup lang="ts">
import { cosmeticVisibilityKeys, defaultCosmeticVisibility, type CosmeticVisibility } from '~~/shared/utils/cosmeticVisibility';

const { t } = useI18n();
const endpoint = '/api/admin/appearance/profile-cosmetics';
const { data: settings, error } = await useFetch<CosmeticVisibility>(endpoint);
const draft = reactive<CosmeticVisibility>({ ...defaultCosmeticVisibility });
const saving = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);
watch(settings, value => value && Object.assign(draft, value), { immediate: true });
const unchanged = computed(() => !settings.value || cosmeticVisibilityKeys.every(key => draft[key] === settings.value?.[key]));

function label(type: (typeof cosmeticVisibilityKeys)[number]) {
  return type === 'profile_scenes' ? t('bonus.shop.ambience') : t('bonus.admin.types.' + type);
}

async function save() {
  if (!settings.value) return;
  saving.value = true;
  message.value = null;
  const requested = { ...draft };
  try {
    const saved = await $fetch<CosmeticVisibility>(endpoint, { method: 'PUT', body: requested });
    if (!cosmeticVisibilityKeys.every(key => saved?.[key] === requested[key])) {
      message.value = { ok: false, text: t('appearance.profiles.failed') };
      return;
    }
    settings.value = saved;
    message.value = { ok: true, text: t('appearance.profiles.saved') };
  } catch {
    message.value = { ok: false, text: t('appearance.profiles.failed') };
  } finally {
    saving.value = false;
  }
}
</script>
