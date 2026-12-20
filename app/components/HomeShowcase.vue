<template>
  <div class="showcase cinema">
    <section v-if="part==='hero'" class="feature" :class="{ portrait: showPrints }" :aria-label="t('appearance.home.hero')">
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
            <div v-if="slide.details.length || slide.quality" class="facts" :aria-hidden="i !== index">
              <span v-for="fact in slide.details" :key="fact">{{ fact }}</span>
              <b v-if="slide.quality">{{ slide.quality }}</b>
            </div>
            <p v-if="slide.description" :aria-hidden="i !== index" dir="auto">{{ slide.description }}</p>
          </template>
          <div class="actions" @pointermove="reflect" @pointerdown="reflect">
            <a v-if="current.href" :href="current.href" class="primary" @click="visit($event, current)">
              <Icon name="ph:info-bold" />{{ t('appearance.home.details') }}
            </a>
            <a href="/torrents" :class="current.href ? 'secondary' : 'primary'" @click="visit($event)">
              <Icon name="ph:squares-four-bold" />{{ t('shell.groups.browse') }}
            </a>
          </div>
        </div>
        <div v-if="showPrints" class="prints" aria-hidden="true">
          <img v-for="(image, n) in prints" :key="image" :src="image" alt="" :class="'print-' + n" />
        </div>
      </div>
      <div v-if="slides.length > 1" class="controls">
        <div class="markers">
          <button v-for="(slide, i) of slides" :key="slide.image" type="button" :aria-label="slide.name"
            :aria-pressed="i === index" @click="select(i)"><span /></button>
          <button v-if="home.rotate" class="play" type="button" :aria-label="t('appearance.home.rotate')" :aria-pressed="playing"
            @click="playing = !playing"><Icon :name="playing ? 'ph:pause-fill' : 'ph:play-fill'" /></button>
        </div>
        <div class="arrows">
          <button type="button" :aria-label="t('poster.previous')" @click="select(index - 1)"><Icon name="ph:caret-left-bold" /></button>
          <button type="button" :aria-label="t('poster.next')" @click="select(index + 1)"><Icon name="ph:caret-right-bold" /></button>
        </div>
      </div>
    </section>
    <div v-if="part==='account'" class="member-row"><slot /></div>
    <section v-if="part==='shelf' && films.length" class="shelf" :aria-label="t('poster.latest')">
      <div class="shelf-title">
        <h2>{{ t('appearance.home.latest') }}</h2>
        <div v-if="overflow" class="arrows ms-auto">
          <button type="button" :aria-label="t('poster.previous')" @click="moveShelf(-1)"><Icon name="ph:caret-left" /></button>
          <button type="button" :aria-label="t('poster.next')" @click="moveShelf(1)"><Icon name="ph:caret-right" /></button>
        </div>
        <a href="/torrents" @click="visit($event)">{{ t('dashboard.seeAll') }}<Icon name="ph:arrow-right" class="rtl:-scale-x-100" /></a>
      </div>
      <ul ref="shelf" class="covers">
        <li v-for="film in films" :key="film.href">
          <a :href="film.href" :title="film.name" @click="visit($event, film)">
            <div class="cover">
              <img :src="film.image" alt="" loading="lazy" />
              <b v-if="film.quality">{{ film.quality }}</b>
            </div>
            <strong>{{ film.name }}</strong>
            <span>{{ film.details.join(' · ') }}</span>
          </a>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import type { HomeFilm } from '~/utils/home';
import type { HomeSettings } from '~~/shared/utils/appearance';

const props = defineProps<{
  part: 'hero' | 'account' | 'shelf';
  home: HomeSettings;
  films: HomeFilm[];
  slides: HomeFilm[];
}>();
const { t } = useI18n();
const shelf = ref<HTMLElement>();
const overflow = ref(false);
function moveShelf(step: number) {
  const el = shelf.value;
  if (!el) return;
  el.scrollBy({ left: (getComputedStyle(el).direction === 'rtl' ? -step : step) * el.clientWidth,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}
watchEffect((cleanup) => {
  const el = shelf.value;
  if (!el) return;
  const measure = () => { overflow.value = el.scrollWidth > el.clientWidth + 1; };
  const observer = new ResizeObserver(measure);
  observer.observe(el);
  const stop = watch(() => [props.films.length, props.home.design], measure, { flush: 'post' });
  cleanup(() => { observer.disconnect(); stop(); });
});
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
  const timer = setInterval(() => {
    if (playing.value && !document.hidden && props.slides.length > 1) {
      index.value = (index.value + 1) % props.slides.length;
    }
  }, 10000);
  onBeforeUnmount(() => {
    motion.removeEventListener('change', syncMotion);
    clearInterval(timer);
  });
});
</script>

<style scoped>
.showcase { font:400 15px/1.5 'Inter',sans-serif; --accent:#c8b7ff; --accent-ink:#211834; --corner:14px }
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
.featured,.facts,.actions,.actions a,.controls,.markers,.arrows,.shelf-title,.shelf-title a,.arrows button,.play { display:flex; align-items:center }
.featured { gap:8px; color:var(--accent); font-weight:600; font-size:14px }
.featured .iconify { font-size:18px }
.copy .headline { grid-area:2/1; margin:13px 0 12px; padding-bottom:.09em; font:800 clamp(56px,6.6cqw,120px)/1.07 'Inter',sans-serif; letter-spacing:-.052em; overflow-wrap:anywhere; text-wrap:balance; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; padding-inline-end:.06em }

.facts { grid-area:3/1; align-content:start; flex-wrap:wrap; gap:11px; font-size:14px; font-weight:500; color:#ffffffeb }
.facts span { display:flex; align-items:center; gap:11px; overflow-wrap:anywhere }
.facts span + span::before { content:''; background:currentColor; opacity:.5; width:4px; height:4px; border-radius:50% }
.facts b,.cover b { padding:2px 6px; border:1px solid #ffffff59; border-radius:5px; font-size:11px; font-weight:600; line-height:1.25; letter-spacing:.02em }
.copy > [aria-hidden=true] { visibility:hidden; pointer-events:none }
.copy > [aria-hidden=false] { animation:appear .4s ease-out }
.copy p { white-space:pre-line; grid-area:4/1; margin-top:18px; max-width:475px; color:#f1eff8da; font-size:clamp(15px,1.14cqw,18px); line-height:1.65; overflow-wrap:anywhere; text-wrap:pretty }
.actions { grid-area:5/1; margin-top:28px; gap:12px; flex-wrap:wrap }
.actions a,.arrows button {
  position:relative; isolation:isolate; overflow:hidden; border:1px solid #ffffff4a;
  background:linear-gradient(155deg,#ffffff32,#ffffff0b 58%,#ffffff19),#1716244a;
  backdrop-filter:blur(20px) saturate(155%); transition:transform .18s,border-color .25s;
}
.actions a { border-radius:50px; gap:9px; padding:0 23px; min-height:46px; font-weight:600; font-size:14px }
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
.shelf { padding:0 var(--gutter) }
.shelf-title { justify-content:space-between; gap:20px; margin-bottom:18px }
.shelf-title h2 { font:700 clamp(22px,1.95cqw,34px)/1.2 'Space Grotesk',sans-serif; letter-spacing:-.045em }
.shelf-title a { gap:8px; font-weight:500; font-size:14px; color:rgb(var(--free)) }
.shelf-title a:hover { text-decoration:underline }
.shelf-title .iconify { font-size:17px }
.covers { --count:6; --gap:clamp(12px,1.45cqw,32px); display:grid; gap:var(--gap); grid-auto-flow:column; grid-auto-columns:calc((100% + var(--gap)) / var(--count) - var(--gap)); overflow-x:auto; scroll-snap-type:x mandatory; scrollbar-width:none; padding-block:4px }
.covers li { scroll-snap-align:start; min-width:0 }
.covers a:focus-visible { outline:2px solid rgb(var(--free)); outline-offset:-2px }
.shelf .arrows button { width:32px; height:32px; border-color:rgb(var(--line-strong)); background:rgb(var(--surface)) }
.shelf .arrows button:hover { background:rgb(var(--hover)) }
.member-row { display:grid; align-items:center; gap:20px; padding:20px var(--gutter); grid-template-columns:minmax(0,1fr) auto; background:linear-gradient(115deg,rgb(var(--surface)),rgb(var(--raised)/.7)); border-bottom:1px solid rgb(var(--line)) }
@container (min-width:1180px) {
  .member-row { grid-template-columns:minmax(175px,1fr) minmax(0,3fr) auto; gap:2cqw }
}
@container (max-width:640px) {
  .member-row { grid-template-columns:minmax(0,1fr); gap:14px }
}
.cover { position:relative; border-radius:var(--corner); overflow:hidden; background:rgb(var(--surface)); aspect-ratio:2/3 }
.cover img { display:block; width:100%; height:100%; object-fit:cover; transition:transform .55s cubic-bezier(.2,.8,.2,1) }
.cover b { position:absolute; top:10px; inset-inline-start:10px; color:white; background:#0b0a14a8; backdrop-filter:blur(14px); border-color:#ffffff30; padding:4px 7px }
.covers a { display:block }
.covers a:hover img { transform:scale(1.06) }
.covers strong,.covers span { display:block; text-overflow:ellipsis; overflow:hidden; white-space:nowrap }
.covers strong { margin-top:10px; font-weight:600 }
.covers span { font-size:13px; color:rgb(var(--ink-2)) }
@keyframes lift { from { opacity:0; transform:translateY(12px) } }
@keyframes appear { from { opacity:.32 } }
@keyframes drift { from { transform:scale(1.035) } to { transform:scale(1) } }

/* Cristal */
.crystal { --accent:#b4f7ed; --accent-ink:#123b37; --corner:22px }
.crystal .scene::after { background:linear-gradient(20deg,#0b1229ad,transparent 80%) }
.crystal .stage { padding-block:46px 32px }
.crystal .copy { position:relative; border-radius:30px; padding:clamp(22px,2.4cqw,60px); background:linear-gradient(120deg,#dbf5ff24,#13223f66); backdrop-filter:blur(var(--blur)) saturate(130%); border:1px solid #ffffff54; box-shadow:0 28px 75px #08082844,inset 0 1px #ffffff50; overflow:hidden }
.crystal .copy::after { content:''; position:absolute; inset:0; background:linear-gradient(113deg,transparent 30%,#ffffff23 48%,transparent 66%); transform:translateX(-110%); transition:transform 1s; pointer-events:none }
.crystal .copy:hover::after { transform:translateX(110%) }
.crystal .copy .headline { font-family:'Space Grotesk',sans-serif; font-size:clamp(44px,5cqw,86px); font-weight:700; letter-spacing:-.05em }
.crystal .covers { --count:3 }
.crystal .covers a { display:grid; grid-template-columns:30% 1fr; gap:4px 16px; align-items:end; padding:10px; border-radius:20px; border:1px solid rgb(var(--ink)/.13); background:linear-gradient(130deg,rgb(var(--ink)/.10),rgb(var(--ink)/.025)) }
.crystal .cover { grid-row:1/3; border-radius:12px }
.crystal .covers strong,.crystal .covers span { min-width:0 }
.crystal .covers span { align-self:start }
.crystal .cover b { display:none }

/* Galerie */
.gallery { --accent:#ffe3a2; --accent-ink:#291b0f }
.gallery .copy .headline { font:700 clamp(48px,5.6cqw,100px)/1.05 'Space Grotesk',sans-serif; letter-spacing:-.055em }
.gallery .stage { padding-block:70px 48px }
.gallery .prints { margin-inline-end:4%; transform:rotate(-4deg) }
.gallery .prints img { transition:transform .5s }
.gallery .print-1 { transform:translateX(-64%) rotate(-12deg) scale(.86) }
.gallery .print-2 { transform:translateX(64%) rotate(16deg) scale(.86) }
.gallery .prints:hover .print-1 { transform:translateX(-74%) rotate(-14deg) scale(.9) }
.gallery .prints:hover .print-2 { transform:translateX(74%) rotate(18deg) scale(.9) }
.gallery .actions a { border-radius:12px }
.gallery .covers { --count:3 }
.gallery .cover { aspect-ratio:1.95 }
.gallery .cover img { object-position:50% 25% }
.gallery .scene::after { background:linear-gradient(90deg,#090911e8,#09091138 87%),linear-gradient(0deg,#090911ad,transparent 65%) }

/* Édito */
.editorial { --accent:rgb(var(--contrast)); --accent-ink:rgb(var(--contrast-inv)); --corner:3px }
.editorial .feature { margin:calc(var(--overlap,0px) + 32px) var(--gutter) 0; color:inherit; background:none; padding:0; border-bottom:1px solid rgb(var(--line)); padding-bottom:30px }
.editorial .scene { left:auto; inset-inline-end:0; width:54%; height:calc(100% - 30px); border-radius:var(--corner) }
.editorial .scene::after { display:none }
.editorial .stage { min-height:clamp(300px,26cqw,540px); padding:22px 0; flex-direction:row }
.editorial .prints { width:54% }
.editorial .copy { width:42%; margin-inline-end:auto }
.editorial .copy .headline,.editorial .shelf-title h2 { font-family:'Source Serif 4',serif; font-weight:500; letter-spacing:-.055em }
.editorial .copy p,.editorial .facts { color:rgb(var(--ink-2)) }
.editorial .secondary,.editorial .facts b,.editorial .arrows button { border-color:rgb(var(--line-strong)); background-color:rgb(var(--raised)) }
.editorial .actions .primary { background:var(--accent) }
.editorial .actions a { border-radius:4px; box-shadow:none }
.editorial .controls { padding:12px 0 0; width:42% }
.editorial .markers span { background:rgb(var(--line-strong)) }
.editorial .markers [aria-pressed=true] span { background:currentColor }

@container (min-width:741px) {
  .editorial.reversed .scene { inset-inline:0 auto }
  .editorial.reversed .stage { flex-direction:row-reverse }
  .editorial.reversed .copy,.editorial.reversed .controls { margin-inline:auto 0 }
}
.editorial .print-0 { border-radius:2px }
.copy .headline.long { font-size:clamp(32px,3.6cqw,70px); line-height:1.1 }

@container (max-width:980px) {
  .copy { width:55% }
  .gallery .prints { height:24cqw }
  .crystal .covers { --count:2 }
  .actions a { padding-inline:15px }
  .crystal .copy { width:52% }
  .cinema .covers,.editorial .covers { --count:3 }
}
@container (max-width:740px) {
  .feature .stage { flex-direction:column-reverse; gap:22px; align-items:stretch; justify-content:flex-start; min-height:0; padding-block:160px 20px }
  .scene img { object-position:72% center }
  .feature:not(.portrait) .scene img { top:var(--overlap,0px); height:76%; mask-image:linear-gradient(black 58%,transparent) }
  .editorial .feature:not(.portrait) .scene img { top:0; height:100%; mask-image:none }
  .markers button { padding-inline:7px }
  .scene::after { background:linear-gradient(0deg,#090911 0%,#090911c7 42%,transparent 83%) }
  .copy,.editorial .copy,.crystal .copy { width:100% }
  .copy .headline,.gallery .copy .headline,.crystal .copy .headline { font-size:clamp(42px,12cqw,70px); margin-block:8px 12px }
  .feature .copy .headline.long { font-size:32px }
  .copy p { font-size:14px; margin-top:12px }
  .facts { font-size:13px }
  .controls { padding-bottom:18px }
  .actions { margin-top:20px; gap:8px }
  .actions a { min-height:42px; padding-inline:15px; font-size:13px }
  .arrows button { width:36px; height:36px }
  .featured { font-size:13px }
  .portrait .stage,.gallery .stage { padding-top:28px }
  .prints,.gallery .prints,.editorial .prints { width:100%; height:185px }
  .crystal .copy { padding:20px; background:#11162a78; border-radius:22px }
  .crystal .covers { --count:1 }
  .gallery .covers { --count:2 }
  .gallery .cover { aspect-ratio:1.2 }
  .editorial .feature { margin-top:calc(var(--overlap,0px) + 16px); padding-bottom:20px }
  .editorial .scene { width:100%; height:225px }
  .editorial .stage { flex-direction:column-reverse; padding:245px 0 10px }
  .editorial .portrait .stage { padding-top:20px; gap:40px }
  .editorial .controls { width:100% }
  .shelf { padding-top:20px }
  .shelf-title { margin-bottom:14px; gap:8px; flex-wrap:wrap }
  .shelf-title a { font-size:12px }
  .cover b { font-size:10px; top:6px; inset-inline-start:6px }
  .covers strong { font-size:14px }
  .covers span { font-size:12px }
}
@container (max-width:520px) {
  .cinema .covers,.editorial .covers { --count:2 }
}
</style>
