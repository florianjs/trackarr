<template>
  <div class="h-24">
    <HomeDesignDock :model-value="home.design" @update:model-value="choose" @settings="settings?.showModal()" />
    <dialog ref="settings" class="card m-auto w-[min(90vw,24rem)] bg-bg-secondary text-text-primary backdrop:bg-black/50 backdrop:backdrop-blur-sm" @click.self="settings?.close()">
      <div class="p-5 space-y-4">
        <h2 class="font-semibold">{{ t('appearance.tabs.home') }}</h2>
        <label class="block text-sm">{{ t('appearance.home.header') }}
          <select v-model="header" class="input w-full mt-2">
            <option v-for="id in HOME_HEADERS" :key="id" :value="id">{{ t('appearance.home.' + id) }}</option>
          </select>
        </label>
        <div class="flex justify-between gap-2">
          <button type="button" class="btn btn-secondary" :disabled="!local" @click="local = null; settings?.close()">{{ t('common.reset') }}</button>
          <button type="button" class="btn btn-primary" @click="settings?.close()">{{ t('common.close') }}</button>
        </div>
      </div>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { HOME_HEADERS, type HomeSettings } from '~~/shared/utils/appearance';
import type { HomeOverride } from '~/utils/home';

const props = defineProps<{ home: HomeSettings }>();
const local = defineModel<HomeOverride | null>();
const { t } = useI18n();
const settings = ref<HTMLDialogElement>();
const header = computed({
  get: () => props.home.header,
  set: (header) => { local.value = { ...local.value, header }; },
});

function choose(design: HomeSettings['design']) {
  local.value = { ...local.value, design };
  window.scrollTo({ top: 0, behavior: 'instant' });
}
</script>
