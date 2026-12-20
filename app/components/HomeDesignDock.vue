<template>
  <div class="dock" :aria-label="t('appearance.tabs.home')" role="group">
    <button class="palette" type="button" :aria-expanded="expanded" :aria-label="t('appearance.tabs.home')"
      :title="t('appearance.tabs.home')" @click="expanded = !expanded">
      <Icon :name="expanded ? 'ph:palette-bold' : 'ph:palette-fill'" />
    </button>
    <template v-if="expanded">
      <div class="choices">
        <button v-for="design in HOME_DESIGNS" :key="design" type="button"
          :title="t('appearance.home.' + design)" :aria-pressed="modelValue === design" @click="emit('update:modelValue', design)">
          <Icon :name="designIcons[design]" />{{ t('appearance.home.' + design) }}
        </button>
      </div>
      <button type="button" class="settings" :aria-label="t('appearance.home.header')" :title="t('appearance.home.header')"
        @click="emit('settings')"><Icon name="ph:sliders-horizontal-bold" /></button>
    </template>
    <button v-if="preview" type="button" :title="t('common.close')" :aria-label="t('common.close')" @click="emit('close')">
      <Icon name="ph:x-bold" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { HOME_DESIGNS, type HomeSettings } from '~~/shared/utils/appearance';
import { designIcons } from '~/utils/home';

defineProps<{ modelValue: HomeSettings['design']; preview?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [design: HomeSettings['design']]; settings: []; close: [] }>();
const { t } = useI18n();
const expanded = ref(true);
</script>

<style scoped>
.dock,.dock button,.choices { display:flex; align-items:center; justify-content:center }
.dock { position:fixed; z-index:25; bottom:max(22px,env(safe-area-inset-bottom)); inset-inline:0; width:max-content; margin-inline:auto; max-width:calc(100vw - 20px); padding:7px; border:1px solid #ffffff38; border-radius:50px; color:white; background:linear-gradient(115deg,#353447de,#171724db); backdrop-filter:blur(32px) saturate(155%); box-shadow:0 10px 40px #0007, inset 0 1px #ffffff20; gap:5px }
.dock button { gap:8px; padding:0 16px; height:42px; white-space:nowrap; border-radius:32px; font-size:14px; font-weight:500; color:#e7e5f5; transition:background .22s,color .22s }
.dock button:hover { background:#ffffff19 }
.dock button[aria-pressed=true] { color:#1e1634; background:#cfbfff; box-shadow:inset 0 1px #ffffff90,0 3px 14px #15063c56; font-weight:600 }
.dock .iconify { font-size:19px; flex:none }
.dock > button { padding:0; width:42px; flex:none }
.dock .palette { color:#d5c6ff }
.dock .palette .iconify { font-size:23px }
.choices { gap:2px; position:relative }
.choices::before,.choices::after { content:''; width:1px; background:#ffffff38; height:20px; margin-inline:5px }
@media(min-width:1024px) {
  .dock { inset-inline-start:15rem; max-width:calc(100vw - 15rem - 24px) }
}
@media(max-width:800px) {
  .dock { padding:5px; gap:0; border-radius:22px; bottom:max(10px,env(safe-area-inset-bottom)) }
  .dock .choices { min-width:0; flex:1 }
  .choices::before,.choices::after { display:none }
  .choices button { flex-direction:column; gap:3px; height:50px; border-radius:16px; padding:0 clamp(4px,1.35vw,12px); font-size:11px }
  .dock > button { width:32px }
}
@media(max-width:480px) {
  .dock { width:calc(100vw - 16px) }
  .dock:has(.palette[aria-expanded=false]) { width:max-content }
  .choices button { flex:1; min-width:0; padding-inline:0; font-size:clamp(9px,2.7vw,12px) }
}
@media(max-width:359px) {
  .choices button { font-size:0; gap:0; height:40px }
}
</style>
