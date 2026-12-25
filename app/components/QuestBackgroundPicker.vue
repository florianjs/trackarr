<template>
  <div class="picker">
    <div class="modes" :class="{ admin: $slots.custom }">
      <button v-for="(icon, mode) in icons" :key="mode" type="button" :data-mode="mode"
        :aria-pressed="active === mode" @click="active = mode">
        <Icon :name="icon" />{{ t('quests.wall.' + mode) }}
      </button>
      <button v-if="$slots.custom" type="button" data-mode="custom" :aria-pressed="active === 'custom'" @click="active = 'custom'">
        <Icon name="ph:upload-simple" />{{ t('quests.wall.custom') }}
      </button>
    </div>
    <slot v-if="active === 'custom'" name="custom" />
    <div v-else class="samples" :class="active">
      <button v-for="choice in questChoices[active]" :key="choice" type="button" :data-bg="choice"
        :style="{ background: questBackground(choice) }" :aria-pressed="model === choice"
        :aria-label="name(choice)" :title="name(choice)" @click="model = choice">
        <img v-if="active === 'scene' || active === 'epic'" :src="questImage(choice, true)" alt="" />
        <span v-if="active !== 'solid'">{{ name(choice) }}</span>
        <Icon v-if="model === choice" name="ph:check-bold" />
      </button>
    </div>
    <label v-if="active === 'solid'">
      <input type="color" :value="color" @input="model = ($event.target as HTMLInputElement).value" />
      {{ t('quests.wall.color') }} <code>{{ color }}</code>
    </label>
  </div>
</template>

<script setup lang="ts">
import { backdropKind, questBackground, questChoices, questImage } from '~~/shared/utils/questBackgrounds';

const model = defineModel<string>({ required: true });
const { t } = useI18n();
const icons = { scene: 'ph:mountains', epic: 'ph:sparkle', solid: 'ph:paint-bucket', gradient: 'ph:gradient', glass: 'ph:drop' };
const slots = useSlots();
function modeFor(value: string) {
  const kind = backdropKind(value);
  return kind === 'custom' && !slots.custom ? 'scene' : kind ?? 'scene';
}
const active = ref(modeFor(model.value));
const color = computed(() => backdropKind(model.value) === 'solid' ? model.value : '#191c3b');
const name = (id: string) => id.startsWith('#') ? id : t('quests.wall.' + id.split('-').at(-1));
watch(model, value => { active.value = modeFor(value); });
</script>

<style scoped>
.picker { container-type:inline-size; font-size:12px; margin-top:10px }
.modes,.samples { display:grid; gap:8px; grid-template-columns:repeat(5,1fr) }
.modes.admin { grid-template-columns:repeat(6,1fr) }
.modes { padding:4px; background:rgb(var(--raised)); border-radius:12px; gap:4px }
button,label { display:flex; align-items:center; gap:5px; border-radius:8px; min-height:34px; min-width:0 }
button { justify-content:center; font-weight:500; overflow-wrap:anywhere }
.modes button:hover,.modes button[aria-pressed=true] { background:rgb(var(--surface)); color:rgb(var(--ink)); box-shadow:0 1px 5px #0001 }
.modes .iconify { font-size:16px; flex:none }
.samples { grid-template-columns:repeat(6,1fr); margin:14px 0 4px; gap:10px }
.samples button { position:relative; isolation:isolate; color:white; aspect-ratio:2/1; overflow:hidden; box-shadow:inset 0 0 0 1px #8080803d }
.samples img { width:100%; height:100%; object-fit:cover; position:absolute; z-index:-1 }
.samples span:not(.iconify) { align-self:end; width:100%; text-align:start; font-size:11px; padding:9px 6px 4px; background:linear-gradient(transparent,#080918dc) }
.samples .iconify { position:absolute; top:4px; inset-inline-end:4px; align-self:auto; width:19px; height:19px; padding:3px; border-radius:50%; background:white; color:#111326; font-size:17px }
.samples button:hover { outline:1px solid rgb(var(--ink-2)); outline-offset:2px }
.samples button[aria-pressed=true] { outline:2px solid rgb(var(--ink)); outline-offset:2px }
.glass button::before { content:""; position:absolute; inset:12% 10%; border:1px solid #fff6; border-radius:7px; background:#fff2; backdrop-filter:blur(6px); z-index:-1 }
.epic button { aspect-ratio:1.55 }
.solid { grid-template-columns:repeat(12,1fr) }
.solid button { aspect-ratio:auto; height:40px }
.solid .iconify { position:static }
label { margin-top:10px; cursor:pointer }
input { background:none; width:40px; height:32px; cursor:pointer }
code { margin-inline-start:auto; text-transform:uppercase }
@container (max-width:760px) {
  .samples { grid-template-columns:repeat(3,1fr) }
  .solid { grid-template-columns:repeat(6,1fr) }
}
@container (max-width:480px) {
  .modes { grid-template-columns:repeat(6,1fr) }
  .modes button { grid-column:span 2; font-size:11px; gap:3px }
  .modes.admin button,.modes button:nth-child(-n+2) { grid-column:span 3 }
  .modes:not(.admin) button:last-child .iconify { display:none }
  .samples:not(.solid) button { aspect-ratio:1.55 }
  .samples span:not(.iconify) { font-size:10px }
}
</style>
