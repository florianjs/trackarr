<template>
  <div class="start" :class="{ several: menu.files.length > 1 }">
    <div class="lead">
      <button type="button" class="go" :aria-label="t('media.play') + ' ' + label.title" @click="emit('play')">
        <Icon name="ph:play-fill" />
      </button>
      <div class="min-w-0">
        <h2><bdi>{{ label.episode }} {{ label.title }}</bdi></h2>
        <p v-if="label.details" class="details"><bdi>{{ label.details }}</bdi></p>
        <p class="cost">{{ cost }}</p>
        <p v-if="menu.policy.percent" class="hint">{{ t(menu.policy.billing === 'file' ? 'media.fileHint' : 'media.piecesHint') }}</p>
      </div>
    </div>
    <div v-if="menu.files.length > 1" class="files" role="radiogroup" :aria-label="t('media.files')">
      <label v-for="item in files" :key="item.index" class="file">
        <input v-model="index" type="radio" name="media-file" :value="item.index" class="sr-only" />
        <span v-if="item.episode" class="num episode">{{ item.episode }}</span>
        <bdi class="truncate">{{ item.title }}</bdi>
        <span class="num size" dir="ltr">{{ formatSize(item.size) }}</span>
      </label>
    </div>
  </div>
</template>

<script setup lang="ts">
import { formatSize } from '~/utils/format';
import { mediaFileLabel } from '~/utils/mediaLabels';
import { mediaCost, type PlayerMenu } from '~~/shared/utils/mediaPlayer';

const props = defineProps<{ menu: PlayerMenu }>();
const emit = defineEmits<{ play: [] }>();
const index = defineModel<number>({ required: true });
const { t } = useI18n();
const files = computed(() => props.menu.files.map(file => ({ ...file, ...mediaFileLabel(file.name) })));
const file = computed(() => props.menu.files.find(f => f.index === index.value) ?? props.menu.files[0]!);
const label = computed(() => mediaFileLabel(file.value.name));
const cost = computed(() => {
  const { percent, billing } = props.menu.policy;
  if (!percent) return t('media.free');
  return t(billing === 'file' ? 'media.amount' : 'media.maximum', { size: `\u2066${formatSize(mediaCost(file.value.size, percent))}\u2069` }); // isolated: "1.9 GB" would read "GB 1.9" in Arabic
});
</script>

<style scoped>
.start { position:absolute; inset:0; display:grid; grid-template-rows:minmax(0,1fr); align-items:end; gap:clamp(20px,4cqw,56px); padding:clamp(18px,3.4cqw,44px) }
.several { grid-template-columns:minmax(0,1fr) minmax(300px,42%) }
.lead { display:flex; align-items:center; gap:clamp(16px,2.4cqw,28px); min-width:0 }
.go { flex:none; display:grid; place-items:center; width:clamp(64px,8cqw,96px); aspect-ratio:1; border-radius:50%; font-size:clamp(26px,3.3cqw,38px); background:var(--glow); color:#14161b; box-shadow:0 0 0 10px color-mix(in srgb,var(--glow) 18%,transparent),0 12px 50px color-mix(in srgb,var(--glow) 35%,transparent); transition:box-shadow .2s,filter .2s }
.go:hover { filter:brightness(1.08); box-shadow:0 0 0 16px color-mix(in srgb,var(--glow) 20%,transparent),0 12px 60px color-mix(in srgb,var(--glow) 50%,transparent) }
h2 { font-family:var(--display,inherit); font-size:clamp(18px,2.5cqw,30px); line-height:1.2; font-weight:600; letter-spacing:-.02em; text-wrap:balance; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden }
.details { margin-top:4px; font-size:14px; color:#ffffffc4 }
.cost { margin-top:12px; font-size:15px; color:#fff }
.hint { margin-top:2px; font-size:13px; color:#ffffffb8 }
.files { align-self:end; max-height:100%; display:grid; grid-template-columns:minmax(0,1fr); gap:2px; overflow-y:auto; min-height:0; padding:8px; border-radius:14px; background:#0b0d11c9; border:1px solid #ffffff1c; scrollbar-color:#ffffff40 transparent }
.file { display:flex; align-items:center; gap:12px; min-height:46px; padding:8px 12px; border-radius:9px; font-size:14px; cursor:pointer; color:#ffffffc9 }
.file:hover { background:#ffffff12 }
.file:has(:checked) { background:color-mix(in srgb,var(--glow) 20%,transparent); color:#fff }
.file:has(:focus-visible) { outline:2px solid var(--glow); outline-offset:-2px }
.file bdi { flex:1; min-width:0 }
.episode { font-weight:600; color:var(--glow) }
.size { font-size:12px; color:#ffffffa6 }
@container (max-width:760px) {
  .start { position:relative; min-height:320px; grid-template-rows:auto; align-content:end }
  .several { grid-template-columns:minmax(0,1fr); padding-top:96px }
  .files { max-height:280px }
}
</style>
