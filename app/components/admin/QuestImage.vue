<template>
  <div class="upload" :aria-busy="loading">
    <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" hidden @change="pick" />
    <button v-if="!src" type="button" class="drop" :disabled="loading" :class="{ hovering }"
      @click="fileInput?.click()" @dragover.prevent="hovering = true" @dragleave="hovering = false" @drop.prevent="drop">
      <Icon :name="loading ? 'ph:circle-notch' : 'ph:upload-simple'" :class="{ 'animate-spin': loading }" />
      <strong>{{ t('quests.wall.uploadImage') }}</strong>
      <span>{{ t('quests.wall.drop') }}</span>
    </button>
    <template v-else>
      <button type="button" class="photo" :aria-pressed="selected" :aria-label="t('quests.wall.custom')" @click="emit('select')">
        <img :src="src" alt="" :style="{ objectPosition: position + '% ' + position + '%' }" />
        <Icon v-if="selected" name="ph:check-circle-fill" />
      </button>
      <label v-if="selected" class="focus">
        {{ t('quests.wall.focus') }}
        <input type="range" min="0" max="100" :value="position" @input="emit('focus', Number(($event.target as HTMLInputElement).value))" />
        <button type="button" :aria-label="t('common.reset')" :title="t('common.reset')" @click="emit('focus', 50)">
          <Icon name="ph:arrow-counter-clockwise" />
        </button>
      </label>
      <button v-else type="button" class="btn btn-primary" @click="emit('select')">{{ t('quests.wall.use') }}</button>
      <div class="actions">
        <button type="button" class="btn btn-secondary" :disabled="loading" @click="fileInput?.click()"><Icon name="ph:upload-simple" />{{ t('appearance.images.replace') }}</button>
        <button type="button" class="btn btn-ghost" :disabled="loading" @click="emit('change', null)"><Icon name="ph:trash" />{{ t('appearance.images.remove') }}</button>
      </div>
    </template>
    <p v-if="failed" role="alert">{{ t('appearance.images.failed') }}</p>
    <p>{{ t('quests.wall.imageHelp') }}</p>
  </div>
</template>

<script setup lang="ts">
import { detectImage } from '~~/shared/utils/imageType';
import { QUEST_IMAGE_BYTES } from '~~/shared/utils/questBackgrounds';

defineProps<{ src?: string | null; selected: boolean; position: number }>();
const emit = defineEmits<{ change: [file: File | null]; select: []; focus: [position: number] }>();
const { t } = useI18n();
const fileInput = ref<HTMLInputElement>();
const hovering = ref(false);
const loading = ref(false);
const failed = ref(false);

function pick(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void check(file);
}
function drop(event: DragEvent) {
  hovering.value = false;
  const file = event.dataTransfer?.files[0];
  if (file) void check(file);
}
async function check(file: File) {
  if (loading.value) return;
  failed.value = false;
  loading.value = true;
  try {
    if (!file.size || file.size > QUEST_IMAGE_BYTES) throw new Error();
    const type = detectImage(new Uint8Array(await file.arrayBuffer()));
    if (!type || type.animated) throw new Error();
    const bitmap = await createImageBitmap(file);
    const pixels = bitmap.width * bitmap.height;
    bitmap.close();
    if (pixels > 50_000_000) throw new Error();
    emit('change', file);
  } catch {
    failed.value = true;
  } finally { loading.value = false; }
}
</script>

<style scoped>
.upload { display:grid; gap:10px; margin-top:14px; font-size:12px; color:rgb(var(--ink-2)) }
.drop { display:grid; justify-items:center; gap:4px; padding:24px 12px; border:1px dashed rgb(var(--line-strong)); border-radius:12px; background:rgb(var(--free)/.04) }
.drop:hover,.drop.hovering { border-color:rgb(var(--free)); background:rgb(var(--free)/.1) }
.drop .iconify { font-size:26px; color:rgb(var(--free)); margin-bottom:5px }
.drop strong { color:rgb(var(--ink)); font-size:14px }
.photo { width:100%; aspect-ratio:2.6; border-radius:10px; overflow:hidden; position:relative }
.photo[aria-pressed=true] { outline:2px solid rgb(var(--free)); outline-offset:2px }
.photo img { width:100%; height:100%; object-fit:cover; position:absolute; inset:0 }
.photo .iconify { position:absolute; top:6px; inset-inline-end:6px; color:white; font-size:22px; filter:drop-shadow(0 1px 3px #000) }
.actions,.focus { display:flex; flex-wrap:wrap; align-items:center; gap:8px }
.actions button { flex:auto; font-size:13px }
.focus input { flex:1; min-width:64px; accent-color:rgb(var(--free)); direction:ltr }
.focus button { padding:5px; font-size:16px }
[role=alert] { color:rgb(var(--danger)) }
</style>
