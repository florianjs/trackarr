<template>
  <div class="showcase cinema">
    <section v-if="part==='hero'" :class="['feature', { portrait: showPrints }, 'tall-' + options.height, 'to-' + options.align, 'veil-' + options.veil, 'by-' + options.transition]" :aria-label="t('appearance.home.hero')">
      <div v-for="(slide, i) in slides" :key="slide.href || slide.image" class="scene"
        :class="{ showing: i === index, blurred: !slide.backdrop }" aria-hidden="true">
        <img v-if="i === index || prepared.has(i)" :src="slide.backdrop || slide.image" alt="" :fetchpriority="i === index ? 'high' : 'low'" />
      </div>
      <div class="stage">
        <div class="copy" :style="{ '--blur': (home.blur ?? 34) + 'px' }">
          <div class="featured">
            <Icon :name="current.href ? 'ph:sparkle-fill' : 'ph:broadcast-bold'" />
            {{ current.href ? t('appearance.home.featured') : t('shell.nav.home') }}
          </div>
          <!-- Each row sizes to the longest slide. Only the active text is accessible. -->
          <template v-for="(slide, i) in slides" :key="slide.href || slide.image">
            <component :is="i === index ? 'h1' : 'div'" class="headline" :class="{ long: slide.name.length > 19 }"
              :aria-hidden="i !== index" :title="slide.name">{{ slide.name }}</component>
            <div v-if="facts[i]!.length || badge(slide)" class="facts" :aria-hidden="i !== index">
              <span v-for="fact in facts[i]" :key="fact" data-allow-mismatch="text">{{ fact }}</span>
              <b v-if="badge(slide)">{{ slide.quality }}</b>
            </div>
            <p v-if="slide.description && options.description" :aria-hidden="i !== index" dir="auto">{{ slide.description }}</p>
          </template>
          <div v-if="options.buttons.length" class="actions" @pointermove="reflect" @pointerdown="reflect">
            <a v-if="current.href && options.buttons.includes('details')" :href="current.href" class="primary" @click="visit($event, current)">
              <Icon name="ph:info-bold" />{{ t('appearance.home.details') }}
            </a>
            <a v-if="options.buttons.includes('browse')" href="/torrents" :class="current.href && options.buttons.includes('details') ? 'secondary' : 'primary'" @click="visit($event)">
              <Icon name="ph:squares-four-bold" />{{ t('shell.groups.browse') }}
            </a>
          </div>
        </div>
        <div v-if="showPrints" class="prints" aria-hidden="true">
          <img v-for="(image, n) in prints" :key="image" :src="image" alt="" :class="'print-' + n" />
        </div>
      </div>
      <div v-if="slides.length > 1 && (options.dots || options.arrows || home.rotate)" class="controls">
        <div class="markers">
          <template v-if="options.dots"><button v-for="(slide, i) of slides" :key="slide.image" type="button" :aria-label="slide.name"
            :aria-pressed="i === index" @click="select(i)"><span /></button></template>
          <button v-if="home.rotate" class="play" type="button" :aria-label="t('appearance.home.rotate')" :aria-pressed="playing"
            @click="playing = !playing"><Icon :name="playing ? 'ph:pause-fill' : 'ph:play-fill'" /></button>
        </div>
        <div v-if="options.arrows" class="arrows">
          <button type="button" :aria-label="t('poster.previous')" @click="select(index - 1)"><Icon name="ph:caret-left-bold" /></button>
          <button type="button" :aria-label="t('poster.next')" @click="select(index + 1)"><Icon name="ph:caret-right-bold" /></button>
        </div>
      </div>
    </section>
    <div v-if="part==='account'" class="member-row"><slot /></div>
  </div>
</template>

<script setup lang="ts">
import { filmBadge, filmFacts, type HomeFilm } from '~/utils/home';
import { blockOptions } from '~~/shared/utils/homeOptions';
import type { HomeSettings } from '~~/shared/utils/appearance';

const props = defineProps<{
  part: 'hero' | 'account';
  home: HomeSettings;
  slides: HomeFilm[];
}>();
const { t } = useI18n();
const options = computed(() => blockOptions('hero', props.home.sections?.find(row => row.id === 'hero')?.options));
const facts = computed(() => props.slides.map(slide => filmFacts(slide, options.value.facts)));
const badge = (slide: HomeFilm) => filmBadge(slide, options.value.facts);
const index = ref(0);
const playing = ref(false);
// Keep visited images mounted for the crossfade. Only fetch one slide ahead
// during autoplay, and leave the initial bandwidth to the visible artwork.
const prepared = reactive(new Set<number>());
watchEffect((cleanup) => {
  if (props.part !== 'hero' || !props.slides.length) return;
  prepared.add(index.value);
  if (!playing.value || props.slides.length < 2) return;
  const next = (index.value + 1) % props.slides.length;
  const timer = setTimeout(() => prepared.add(next), 3500);
  cleanup(() => clearTimeout(timer));
});
const current = computed(() => props.slides[index.value] ?? props.slides[0]!);
// Reserve the same artwork area across mixed poster-only and wide releases.
const showPrints = computed(() => props.slides.some(slide => !slide.backdrop || (props.home.showPoster && slide.image !== slide.backdrop)));

function reflect(event: PointerEvent) {
  const button = (event.target as Element).closest('a');
  if (!button || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rect = button.getBoundingClientRect();
  button.style.setProperty('--x', (event.clientX - rect.left) + 'px');
  button.style.setProperty('--y', (event.clientY - rect.top) + 'px');
}

const prints = computed(() => {
  const film = current.value;
  return film.backdrop && (film.backdrop === film.image || !props.home.showPoster) ? [] : [film.image];
});

function visit(event: MouseEvent, film?: HomeFilm) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  navigateTo(film?.href || '/torrents');
}

function select(i: number) {
  playing.value = false;
  index.value = (i + props.slides.length) % props.slides.length;
}

watch(() => [props.slides[0]?.image, props.slides.length] as const, ([image, length], [previous]) => {
  if (image !== previous || index.value >= length) {
    prepared.clear();
    index.value = 0;
    if (length) prepared.add(0);
  }
});
onMounted(() => {
  if (props.part !== 'hero') return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const syncMotion = () => { playing.value = props.home.rotate && !motion.matches; };
  syncMotion();
  watch(() => props.home.rotate, syncMotion);
  motion.addEventListener('change', syncMotion);
  let timer: ReturnType<typeof setInterval>;
  watch(() => options.value.interval, (seconds) => {
    clearInterval(timer);
    timer = setInterval(() => {
      if (playing.value && !document.hidden && props.slides.length > 1) {
        index.value = (index.value + 1) % props.slides.length;
      }
    }, seconds * 1000);
  }, { immediate: true });
  onBeforeUnmount(() => {
    motion.removeEventListener('change', syncMotion);
    clearInterval(timer);
  });
});
</script>

<style scoped>
.showcase { font:400 15px/1.5 'Inter',sans-serif; --accent:var(--site-accent,#c8b7ff); --accent-ink:#211834; --corner:var(--site-corner,14px) }
.feature { position:relative; isolation:isolate; color:white; background:#0b0a14; padding-top:var(--overlap,0px); overflow:hidden }
.scene,.scene::after,.scene img { position:absolute; inset:0; width:100%; height:100% }
.scene { z-index:-1; overflow:hidden; opacity:0; transition:opacity .55s ease }
.scene.showing { opacity:1 }
.scene img { object-fit:cover; object-position:65% 42% }
.scene.showing img { animation:drift 18s ease-out both }
.feature:dir(rtl) .scene::after { transform:scaleX(-1) }
.scene::after { content:''; background:linear-gradient(90deg,#090911ef 0%,#090911bd 21%,#0b0b1830 57%,transparent 80%),linear-gradient(0deg,#090911e3,transparent 35%) }
.scene.blurred img { filter:blur(55px) saturate(1.45); scale:1.28 }
.scene.blurred::after { background:linear-gradient(100deg,#0b0b16ef,#1010215e 75%),linear-gradient(0deg,#0a0915ad,transparent 65%) }
.stage { display:flex; align-items:center; justify-content:space-between; gap:4cqw; padding:44px max(var(--gutter), 4cqw) 36px; min-height:clamp(365px,31cqw,560px) }
.copy { display:grid; grid-template-columns:minmax(0,1fr); width:min(48%,640px); min-width:0; animation:lift .55s cubic-bezier(.15,.83,.3,1) }
.featured,.facts,.actions,.actions a,.controls,.markers,.arrows,.arrows button,.play { display:flex; align-items:center }
.featured { gap:8px; color:var(--accent); font-weight:600; font-size:14px }
.featured .iconify { font-size:18px }
.copy .headline { grid-area:2/1; margin:13px 0 12px; padding-bottom:.09em; font:800 clamp(56px,6.6cqw,120px)/1.07 var(--site-title,'Inter',sans-serif); letter-spacing:-.052em; overflow-wrap:anywhere; text-wrap:balance; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; padding-inline-end:.06em }

.facts { grid-area:3/1; align-content:start; flex-wrap:wrap; gap:11px; font-size:14px; font-weight:500; color:#ffffffeb }
.facts span { display:flex; align-items:center; gap:11px; overflow-wrap:anywhere }
.facts span + span::before { content:''; background:currentColor; opacity:.5; width:4px; height:4px; border-radius:50% }
.facts b { padding:2px 6px; border:1px solid #ffffff59; border-radius:5px; font-size:11px; font-weight:600; line-height:1.25; letter-spacing:.02em }
.copy > [aria-hidden=true] { visibility:hidden; pointer-events:none }
.copy > [aria-hidden=false] { animation:appear .4s ease-out }
.copy p { white-space:pre-line; grid-area:4/1; margin-top:18px; max-width:475px; color:#f1eff8da; font-size:clamp(15px,1.14cqw,18px); line-height:1.65; overflow-wrap:anywhere; text-wrap:pretty }
.actions { grid-area:5/1; margin-top:28px; gap:12px; flex-wrap:wrap }
.actions a,.arrows button {
  position:relative; isolation:isolate; overflow:hidden; border:1px solid #ffffff4a;
  background:linear-gradient(155deg,#ffffff32,#ffffff0b 58%,#ffffff19),#1716244a;
  backdrop-filter:blur(20px) saturate(155%); transition:transform .18s,border-color .25s;
}
.actions a { border-radius:var(--site-corner,50px); gap:9px; padding:0 23px; min-height:46px; font-weight:600; font-size:14px }
.actions .iconify { font-size:19px; transition:transform .4s cubic-bezier(.15,.83,.3,1) }
.actions .primary {
  color:var(--accent-ink); border-color:#ffffff8a; background-color:var(--accent);
  background:linear-gradient(155deg,#ffffff59,transparent 58%,#ffffff22),color-mix(in srgb,var(--accent) 72%,transparent);
}
.actions a::before,.arrows button::before {
  content:''; pointer-events:none; position:absolute; inset:0; border-radius:inherit; padding:1px;
  background:linear-gradient(135deg,#fff9,transparent 38%,transparent 60%,#fff5);
  mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); mask-composite:exclude;
}
.actions a::after {
  content:''; position:absolute; inset:0; z-index:-1; pointer-events:none; opacity:0;
  background:radial-gradient(85px circle at var(--x,50%) var(--y,50%),#fff6,transparent 85%);
  transition:opacity .3s;
}
.actions a:is(:hover,:focus-visible,:active)::after { opacity:1 }
.actions a:focus-visible { outline:2px solid var(--accent); outline-offset:4px }
.actions a:hover,.arrows button:hover { border-color:#fffd }
@media (prefers-reduced-motion:no-preference) {
  .actions a:active,.arrows button:active { transform:scale(.96) }
  .actions .secondary:hover .iconify { transform:rotate(90deg) }
  .actions .primary:hover .iconify { transform:scale(1.15) }
}
.controls { padding:0 max(var(--gutter), 4cqw) 24px; justify-content:space-between; gap:16px }
.markers button { padding:12px 8px }
.markers button:first-child { margin-inline-start:-8px }
.markers span { display:block; width:8px; height:8px; background:#ffffff70; border-radius:8px; transition:width .32s,background .32s }
.markers [aria-pressed=true] span { background:var(--accent); width:34px }
.play { margin-inline-start:8px }
.arrows { gap:10px }
.arrows button { width:42px; height:42px; border-radius:100%; justify-content:center; font-size:17px; transition:background .25s }
.arrows:dir(rtl) .iconify { transform:scaleX(-1) }
.prints { position:relative; width:42%; height:clamp(280px,23cqw,420px); animation:lift .6s ease-out }
.prints img { position:absolute; left:50%; translate:-50%; height:100%; aspect-ratio:2/3; object-fit:cover; object-position:70%; box-shadow:0 18px 56px #05041263; border:1px solid #ffffff30; border-radius:var(--corner) }
.print-0 { z-index:2 }
.member-row { display:grid; align-items:center; gap:20px; padding:20px var(--gutter); grid-template-columns:minmax(0,1fr) auto; background:linear-gradient(115deg,rgb(var(--surface)),rgb(var(--raised)/.7)); border-bottom:1px solid rgb(var(--line)) }
@container (min-width:1180px) {
  .member-row { grid-template-columns:minmax(175px,1fr) minmax(0,3fr) auto; gap:2cqw }
}
@container (max-width:640px) {
  .member-row { grid-template-columns:minmax(0,1fr); gap:14px }
}
@keyframes lift { from { opacity:0; transform:translateY(12px) } }
@keyframes appear { from { opacity:.32 } }
@keyframes drift { from { transform:scale(1.035) } to { transform:scale(1) } }

/* Options of the banner */
.tall-small .stage { min-height:clamp(250px,21cqw,380px); padding-block:26px 20px }
.tall-large .stage { min-height:clamp(460px,40cqw,720px) }
.tall-full .stage { min-height:max(460px,calc(100svh - 190px)) }
.to-center .stage { justify-content:center }
.to-center .copy { width:min(76%,820px); text-align:center; justify-items:center }
.to-center .facts,.to-center .actions { justify-content:center }
.to-center .scene::after { background:linear-gradient(0deg,#090911e8,#0909118c 55%,#09091166) }
.to-end .stage { flex-direction:row-reverse }
.to-end .scene::after { transform:scaleX(-1) }
.to-end:dir(rtl) .scene::after { transform:none }
.veil-light .scene::after { opacity:.62 }
.veil-strong .scene::after { background-color:#0909116b }
.by-slide .scene { transform:translateX(7%); transition:opacity .5s ease,transform .7s cubic-bezier(.15,.83,.3,1) }
.by-slide .scene.showing { transform:none }
.by-cut .scene { transition:none }
.copy .headline.long { font-size:clamp(32px,3.6cqw,70px); line-height:1.1 }

@container (max-width:980px) {
  .copy { width:55% }
  .actions a { padding-inline:15px }
}
@container (max-width:740px) {
  .feature .stage { flex-direction:column-reverse; gap:22px; align-items:stretch; justify-content:flex-start; min-height:0; padding-block:160px 20px }
  .scene img { object-position:72% center }
  .feature:not(.portrait) .scene img { top:var(--overlap,0px); height:76%; mask-image:linear-gradient(black 58%,transparent) }
  .markers button { padding-inline:7px }
  .scene::after { background:linear-gradient(0deg,#090911 0%,#090911c7 42%,transparent 83%) }
  .feature .copy { width:100% }
  .copy .headline { font-size:clamp(42px,12cqw,70px); margin-block:8px 12px }
  .feature .copy .headline.long { font-size:32px }
  .copy p { font-size:14px; margin-top:12px }
  .facts { font-size:13px }
  .controls { padding-bottom:18px }
  .actions { margin-top:20px; gap:8px }
  .actions a { min-height:42px; padding-inline:15px; font-size:13px }
  .arrows button { width:36px; height:36px }
  .featured { font-size:13px }
  .portrait .stage { padding-top:28px }
  .prints { width:100%; height:185px }
}
</style>
