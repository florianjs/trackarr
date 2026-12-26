<template>
  <section class="poster" :class="[launch.design, { plain, light, glass: launch.glass }]" :style="palette">
    <img v-if="!colors" class="scene" :src="'/scenes/' + launch.design + '.webp'" alt="" fetchpriority="high">
    <img v-if="media && !video && !broken" class="scene custom" :src="media" alt="" :style="focus" @error="broken = true">
    <video v-if="media && video && requested && !broken" ref="player" :key="media"
      class="scene custom" :class="{ waiting: !started }" :style="focus" :src="media"
      muted loop playsinline autoplay aria-hidden="true" @error="broken = true"
      @playing="playing = started = true" @pause="playing = false" />
    <div class="veil"></div>
    <div class="copy">
      <p class="brand"><TrackarrMark class="mark" />{{ site }}</p>
      <h1>{{ launch.title }}</h1>
      <PluginClock :key="launch.endsAt" :ends-at="launch.endsAt" @expired="$emit('expired')" />
      <div class="actions"><slot /></div>
    </div>
    <button v-if="video && !broken" type="button" class="playback" :aria-label="t(playing ? 'plugins.pauseVideo' : 'plugins.playVideo')" @click="toggle">
      <Icon :name="playing ? 'ph:pause-fill' : 'ph:play-fill'" />
    </button>
    <p v-if="broken && preview" class="notice" role="alert">{{ t('plugins.badMedia') }}</p>
  </section>
</template>

<script setup lang="ts">
import { LAUNCH_COLORS, type Launch } from '~~/shared/utils/sitePlugins';
const props = defineProps<{ launch: Launch; site: string; preview?: boolean; local?: { url: string; video: boolean } }>();
defineEmits<{ expired: [] }>();
const { t } = useI18n();
const media = computed(() => props.local?.url || (props.launch.media ? '/uploads/' + props.launch.media : ''));
const video = computed(() => props.local?.video ?? /\.(mp4|webm)$/.test(media.value));
const colors = computed(() => props.launch.design === 'solid' || props.launch.design === 'gradient');
const plain = computed(() => colors.value && (!media.value || broken.value || (video.value && !started.value)));
const palette = computed(() => ({
  '--from': props.launch.color ?? LAUNCH_COLORS[0], '--to': props.launch.colorEnd ?? LAUNCH_COLORS[1],
}));
function brightness(hex: string) {
  const rgb = Number.parseInt(hex.slice(1), 16);
  return ((rgb >> 16) * 299 + ((rgb >> 8) & 255) * 587 + (rgb & 255) * 114) / 1000;
}
const light = computed(() => plain.value && brightness(palette.value['--from']) > 145
  && (props.launch.design === 'solid' || brightness(palette.value['--to']) > 145));
const focus = computed(() => ({ objectPosition: (props.launch.focus ?? 50) + '% center' }));
const player = ref<HTMLVideoElement>();
const requested = ref(false);
const playing = ref(false);
const started = ref(false);
const broken = ref(false);

onMounted(() => {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  function reset() {
    broken.value = started.value = playing.value = false;
    requested.value = !motion.matches;
  }
  watch(media, reset, { immediate: true });
  motion.addEventListener('change', reset);
  onBeforeUnmount(() => motion.removeEventListener('change', reset));
});

async function toggle() {
  if (playing.value) return player.value?.pause();
  requested.value = true;
  await nextTick();
  await player.value?.play().catch(() => { broken.value = true; });
}
</script>

<style scoped>
.poster { position:relative; isolation:isolate; display:grid; align-items:center; overflow:hidden; container-type:inline-size; font-family:'IBM Plex Sans',sans-serif; color:#f8fbff; background:#05151c; --cta:#ffd28a; --on-cta:#18202a }
.scene,.veil { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; object-position:74% 35%; pointer-events:none; z-index:-2 }
.waiting { opacity:0 }
.veil { z-index:-1; background:linear-gradient(90deg,rgba(2,10,19,.89),rgba(2,10,19,.65) 38%,transparent 73%),linear-gradient(transparent 62%,rgba(0,7,14,.62)) }
.copy { width:min(48%,710px); margin:clamp(42px,6cqi,108px) auto clamp(48px,7cqi,124px) 7%; text-align:start; overflow-wrap:anywhere; text-shadow:0 2px 18px #0006 }
.brand { display:flex; align-items:center; gap:.7em; font-size:clamp(17px,1.7cqi,26px); font-weight:600; letter-spacing:.03em; margin-bottom:clamp(28px,4cqi,72px) }
.mark { width:1.55em; height:1.55em; flex:none; filter:brightness(0) invert(1) }
h1 { font:700 clamp(38px,5.25cqi,88px)/1.01 'Space Grotesk',sans-serif; letter-spacing:-.05em; text-wrap:balance; margin-bottom:clamp(22px,3cqi,50px) }
.copy :deep(.clock) { max-width:32rem }
.copy :deep(.digits) { margin-bottom:1.4rem }
.copy :deep(time) { text-align:start; font-size:1rem }
.atlas { --cta:#ffe5ba; --on-cta:#271608; --clock-font:'Source Serif 4',serif }
.atlas h1 { font-family:'Source Serif 4',serif; font-weight:500; font-style:italic; letter-spacing:-.035em }
.eclipse { --cta:#ebd5ff; --on-cta:#21122a; --clock-font:'IBM Plex Mono',monospace }
.citadel { --cta:#ffe1a0 }
.aurora { --cta:#a5ffdc }
.neon { --cta:#ffb5e3 }
.abyss { --cta:#b4edff }
.ember { --cta:#ffb58b }
.eclipse h1 { font-weight:500; letter-spacing:-.025em }
.actions { margin-top:clamp(24px,3cqi,48px); display:flex; flex-wrap:wrap; align-items:center; gap:1.5rem }
.actions :deep(.reserve) { display:inline-block; background:var(--cta); color:var(--on-cta); padding:1rem 1.65rem; border-radius:30px; font-weight:600; text-shadow:none }
.actions :deep(.reserve:hover) { filter:brightness(1.09) }
.atlas .actions :deep(.reserve) { border-radius:4px }
.actions :deep(.enter) { color:inherit; font-weight:500; text-decoration:underline; text-underline-offset:5px }
.playback { position:absolute; top:16px; right:16px; display:grid; place-items:center; width:44px; height:44px; border-radius:50%; background:#030810b3; color:white; border:1px solid #fff6 }
.notice { padding:1rem; background:#000c; color:white }
.solid { background:var(--from) }
.gradient { background:linear-gradient(125deg,var(--from),var(--to)) }
.plain { --cta:white; --on-cta:#132235 }
.plain .veil { background:none }
.gradient.plain:not(.light) .veil { background:radial-gradient(ellipse at center,#070c1eaa,transparent 90%) }
.light { color:#101625; --cta:#111827; --on-cta:#fff }
.light .mark { filter:brightness(0) }
.plain .copy { width:min(92%,740px); margin:4rem auto; text-align:center; text-shadow:none }
.plain .copy :deep(.clock) { margin:auto }
.plain .copy :deep(time) { text-align:center }
.plain .brand,.plain .actions { justify-content:center }
.glass .copy { padding:clamp(22px,4cqi,64px); border-radius:28px; backdrop-filter:blur(24px) saturate(135%); border:1px solid #ffffff45; background:linear-gradient(135deg,#ffffff1a,#ffffff06),#07102070; box-shadow:inset 0 1px 0 #ffffff35,0 30px 90px #03081633 }
.glass.light .copy { background:linear-gradient(130deg,#ffffff80,#ffffff30) }
.glass h1 { font-size:clamp(32px,4.35cqi,78px) }
@container (max-width:760px) {
  .scene { height:60%; object-position:81% center }
  .veil { background:linear-gradient(transparent 12%,#05151c88 31%,#05151c 60%) }
  .copy { width:min(90%,490px); margin:auto auto 0; padding:clamp(180px,54cqi,285px) 0 42px; text-align:center }
  .glass:not(.plain) .copy { margin-block:clamp(150px,50cqi,260px) 25px; padding:22px 14px }
  .plain .copy { margin-block:2rem }
  .solid:not(.plain) .veil,.gradient:not(.plain) .veil { background:linear-gradient(transparent,#05151c 60%) }
  .brand { justify-content:center; margin-bottom:22px }
  h1 { font-size:clamp(30px,9cqi,51px); margin-bottom:26px }
  .actions { justify-content:center; gap:1.1rem }
  .copy :deep(time) { text-align:center; font-size:.875rem }
}
</style>
