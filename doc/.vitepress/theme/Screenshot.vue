<script setup lang="ts">
import { useData, withBase } from 'vitepress'
import { computed, ref } from 'vue'

const props = defineProps<{ name: string; caption: string; themed?: boolean }>()
const { isDark } = useData()
const src = computed(() => {
  const suffix = props.themed && isDark.value ? '-dark' : ''
  return withBase('/screens/' + props.name + suffix + '.webp')
})
const viewer = ref<HTMLDialogElement>()
</script>

<template>
  <figure>
    <button class="zoom" type="button" :aria-label="'Enlarge screenshot. ' + caption" @click="viewer?.showModal()">
      <img :src="src" :alt="caption" loading="lazy" />
    </button>
    <figcaption>{{ caption }}</figcaption>
    <dialog ref="viewer" :aria-label="caption" @click="viewer?.close()">
      <button type="button" aria-label="Close screenshot" autofocus>×</button>
      <img :src="src" :alt="caption" loading="lazy" />
    </dialog>
  </figure>
</template>

<style scoped>
figure { margin: 24px 0; }
.zoom { display: block; cursor: zoom-in; border-radius: 12px; border: 1px solid var(--vp-c-divider); }
figcaption { margin-top: 8px; font-size: 14px; color: var(--vp-c-text-2); }
dialog { background: transparent; padding: 0; margin: auto; max-width: 96vw; max-height: 96dvh; cursor: zoom-out; }
dialog::backdrop { background: #02090de6; }
dialog img { max-height: 85dvh; object-fit: contain; }
dialog button { position: sticky; left: calc(100% - 40px); top: 0; background: #080808dd; border-radius: 50%; display: block; font-size: 30px; margin: 0 0 6px auto; width: 40px; height: 40px; color: white; }
@media (max-width: 760px) {
  dialog img { width: 740px; max-width: none; max-height: none; }
}
</style>
