<template>
  <div class="space-y-3">
    <div class="themes">
      <button v-for="item in LAUNCH_DESIGNS" :key="item" type="button" :aria-pressed="design === item"
        @click="design = item">
        <span v-if="item === 'solid' || item === 'gradient'" class="swatch"
          :style="{ background: item === 'solid' ? color : 'linear-gradient(125deg,' + color + ',' + colorEnd + ')' }" />
        <img v-else :src="'/scenes/thumbs/' + item + '.webp'" alt="">
        <span>{{ t('plugins.' + item) }}</span>
      </button>
    </div>
    <div class="flex flex-wrap gap-4 items-center text-sm">
      <label v-if="design === 'solid' || design === 'gradient'" class="choice">
        <input type="color" v-model="color">{{ t('plugins.color') }}
      </label>
      <label v-if="design === 'gradient'" class="choice">
        <input type="color" v-model="colorEnd">{{ t('plugins.colorEnd') }}
      </label>
      <label class="choice"><input type="checkbox" v-model="glass">{{ t('plugins.glass') }}</label>
    </div>
    <div class="flex flex-wrap gap-2 items-center">
      <input ref="picker" hidden type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" @change="pick">
      <button type="button" class="btn btn-secondary" @click="picker?.click()"><Icon name="ph:upload-simple" />{{ t('plugins.media') }}</button>
      <button v-if="file || stored" type="button" class="btn btn-ghost" @click="clear">{{ t('common.remove') }}</button>
    </div>
    <p v-if="invalid" role="alert" class="text-sm text-danger">{{ t('plugins.badMedia') }}</p>
    <p class="text-xs text-text-secondary leading-relaxed">{{ t('plugins.mediaHint') }}</p>
    <label v-if="file || stored" class="grid gap-1 text-sm">
      <span class="truncate">{{ file?.name || stored }}</span>
      {{ t('plugins.focus') }}
      <input v-model.number="focus" type="range" dir="ltr" min="0" max="100">
    </label>
  </div>
</template>

<script setup lang="ts">
import { LAUNCH_DESIGNS, LAUNCH_BYTES, type Launch } from '~~/shared/utils/sitePlugins';
const { t } = useI18n();
const design = defineModel<Launch['design']>('design', { required: true });
const color = defineModel<string>('color', { required: true });
const colorEnd = defineModel<string>('colorEnd', { required: true });
const glass = defineModel<boolean>('glass', { required: true });
const focus = defineModel<number>('focus', { required: true });
const file = defineModel<File>('file');
const stored = defineModel<string>('stored');
const emit = defineEmits<{ preview: [value?: { url: string; video: boolean }] }>();
const picker = ref<HTMLInputElement>();
const invalid = ref(false);
function pick() {
  const next = picker.value?.files?.[0];
  if (!next) return;
  if (picker.value) picker.value.value = '';
  invalid.value = !next.size || next.size > LAUNCH_BYTES || !['image/jpeg','image/webp','image/png','video/mp4','video/webm'].includes(next.type);
  if (!invalid.value) {
    file.value = next;
    focus.value = 50;
  }
}
function clear() {
  file.value = undefined;
  stored.value = undefined;
  invalid.value = false;
  focus.value = 50;
}
watch(file, (value, _, cleanup) => {
  if (!value) return emit('preview');
  const url = URL.createObjectURL(value);
  emit('preview', { url, video: value.type.startsWith('video/') });
  cleanup(() => URL.revokeObjectURL(url));
}, { immediate: true });
</script>

<style scoped>
.themes { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(88px,30%),1fr)); gap:.65rem }
.themes button { border-radius:10px; padding:3px; border:2px solid transparent; font-size:.875rem; font-weight:500; overflow-wrap:anywhere }
.themes button[aria-pressed=true] { border-color:var(--site-tone); color:var(--site-tone) }
.choice { display:flex; align-items:center; gap:6px; cursor:pointer }
.choice input[type=color] { width:2.25rem; height:2rem; background:transparent; cursor:pointer }
.themes img,.swatch { display:block; width:100%; aspect-ratio:1.55; object-fit:cover; object-position:80% center; border-radius:6px; margin-bottom:5px }
</style>
