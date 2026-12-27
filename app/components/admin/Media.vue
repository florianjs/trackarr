<template>
  <form class="card" @submit.prevent="save">
    <div class="card-header">
      <h3 class="flex items-center gap-2 text-sm font-medium">
        <Icon name="ph:play-circle" />{{ t('media.title') }}
      </h3>
    </div>
    <div v-if="form" class="card-body space-y-5 text-sm">
      <div v-if="demo" class="space-y-2 border-b border-border pb-4">
        <p>ALMA and Chajnantor · <a class="underline" href="https://www.eso.org/public/videos/eso9928a/">ESO</a> · CC BY 4.0</p>
        <p class="text-text-secondary">{{ t('media.demo') }}</p>
        <button type="button" class="btn btn-secondary" :disabled="saving" @click="seed">
          <Icon name="ph:download-simple" />{{ t('media.seed') }}
        </button>
      </div>
      <label class="flex items-center gap-2 font-medium">
        <input v-model="form.enabled" type="checkbox" />{{ t('media.enable') }}
      </label>
      <p class="text-text-secondary max-w-2xl">{{ t('media.hint') }}</p>
      <fieldset class="space-y-2">
        <legend class="mb-2 font-medium">{{ t('media.rate') }}</legend>
        <div class="flex flex-wrap gap-2">
          <button v-for="(label, i) of ['normal', 'reduced', 'free']" :key="label" type="button"
            :aria-pressed="rate === i" class="btn" :class="rate === i ? 'btn-primary' : 'btn-secondary'"
            @click="form.percent = [100, 50, 0][i]!">{{ t('media.' + label) }}</button>
        </div>
        <label v-if="rate === 1" class="flex items-center gap-3 max-w-sm">
          <input v-model.number="form.percent" class="grow" type="range" min="1" max="99" :aria-label="t('media.rate')" />
          <output class="num">{{ form.percent }} %</output>
        </label>
      </fieldset>
      <fieldset v-if="form.percent" class="space-y-2">
        <label v-for="method of ['pieces', 'file']" :key="method" class="flex items-center gap-2">
          <input v-model="form.billing" type="radio" name="billing" :value="method" />{{ t('media.' + method) }}
        </label>
      </fieldset>
      <label class="flex items-center gap-2">
        <input v-model="form.intro" type="checkbox" />{{ t('media.intro') }}
      </label>
      <video v-if="form.intro" class="w-full max-w-sm rounded-md bg-[#000]" controls playsinline preload="none" poster="/intro.jpg"
        src="/intro.mp4" :aria-label="t('media.intro')" />
      <button class="btn btn-primary" :disabled="saving">{{ t(saving ? 'common.saving' : 'common.save') }}</button>
    </div>
    <p v-else class="card-body" role="status">{{ t(error ? 'common.error' : 'common.loading') }}</p>
  </form>
</template>

<script setup lang="ts">
import { useNotificationStore } from '~/stores/notifications';

const { t } = useI18n();
const demo = useDemoMode();
const notifications = useNotificationStore();
const { data: form, error } = await useFetch('/api/admin/media', { deep: true });
const saving = ref(false);
const rate = computed(() => form.value?.percent === 100 ? 0 : form.value?.percent === 0 ? 2 : 1);

async function seed() {
  saving.value = true;
  try {
    const blob = await $fetch<Blob>('/api/admin/media-demo', { method: 'POST', body: {}, responseType: 'blob' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'ALMA-ESO.torrent';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    void refreshNuxtData('shared:/api/branding');
  } catch {
    notifications.error(t('common.error'));
  } finally {
    saving.value = false;
  }
}

async function save() {
  saving.value = true;
  try {
    await $fetch('/api/admin/media', { method: 'PUT', body: form.value });
    if (demo.value) void refreshNuxtData('shared:/api/branding');
    notifications.success(t('common.saved'));
  } catch {
    notifications.error(t('common.error'));
  } finally {
    saving.value = false;
  }
}
</script>
