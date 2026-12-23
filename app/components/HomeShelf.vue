<template>
  <section v-if="shown.length" class="shelf" :class="['shape-' + options.shape, 'caption-' + options.caption, 'fx-' + options.hover, { marquee, grid: options.scroll === 'grid', wordy }]"
    :style="{ '--wide': columns[0], '--mid': columns[1], '--narrow': columns[2], '--space': gaps[options.gap] }" :aria-label="title">
    <div v-if="options.heading || options.link || moving || overflow" class="shelf-title">
      <h2 v-if="options.heading">{{ title }}</h2>
      <div class="arrows ms-auto">
        <button v-if="moving" type="button" :aria-label="t('appearance.home.rotate')" :aria-pressed="playing" @click="playing = !playing">
          <Icon :name="playing ? 'ph:pause-fill' : 'ph:play-fill'" />
        </button>
        <template v-if="overflow && !marquee">
          <button type="button" :aria-label="t('poster.previous')" @click="step(-1)"><Icon name="ph:caret-left" /></button>
          <button type="button" :aria-label="t('poster.next')" @click="step(1)"><Icon name="ph:caret-right" /></button>
        </template>
      </div>
      <NuxtLink v-if="options.link" :to="all">{{ t('dashboard.seeAll') }}<Icon name="ph:arrow-right" class="rtl:-scale-x-100" /></NuxtLink>
    </div>
    <div class="window" @pointerenter="pointed = true" @pointerleave="pointed = false" @focusin="focused = true" @focusout="focused = false">
      <!-- The endless strip shows the list twice: the copy takes clicks, but not the keyboard -->
      <ul v-for="copy in marquee ? 2 : 1" :key="copy" :ref="(el) => { if (copy === 1) list = el as HTMLElement }" class="covers"
        :class="{ paused: held || !playing }" :style="{ animationDuration: shown.length * pace[options.speed] + 's' }"
        :aria-hidden="copy > 1 || undefined">
        <li v-for="film in shown" :key="film.href">
          <NuxtLink :to="film.href!" :title="film.name" :tabindex="copy > 1 ? -1 : undefined">
            <div class="cover">
              <img :src="options.shape === 'wide' ? film.backdrop || film.image : film.image" alt="" loading="lazy" />
              <b v-if="filmBadge(film, options.facts)">{{ filmBadge(film, options.facts) }}</b>
              <HomeSwarm v-if="options.caption !== 'over'" class="swarm-badge" :info="film.info" :facts="options.facts" />
            </div>
            <div v-if="options.caption !== 'none'" class="caption">
              <HomeSwarm v-if="options.caption === 'over'" class="swarm-line" :info="film.info" :facts="options.facts" />
              <strong>{{ film.name }}</strong>
              <span v-if="facts(film)" data-allow-mismatch="text">{{ facts(film) }}</span>
            </div>
          </NuxtLink>
        </li>
      </ul>
    </div>
  </section>
</template>

<script setup lang="ts">
import { filmBadge, filmFacts, type HomeFilm } from '~/utils/home';
import { flattenCategories } from '~~/shared/utils/categoryTree';
import { blockOptions, type StoredOptions } from '~~/shared/utils/homeOptions';

const props = defineProps<{ films: HomeFilm[]; stored?: StoredOptions }>();
const { t } = useI18n();
const options = computed(() => blockOptions('shelf', props.stored));
const shown = computed(() => props.films.slice(0, options.value.count));
/** More than the usual line holds: two lines rather than cut */
const wordy = computed(() => options.value.facts.filter((fact) => ['year', 'category', 'size', 'age'].includes(fact)).length > 3);
const facts = (film: HomeFilm) => filmFacts(film, options.value.facts).join(' · ');

const { data: categories } = useSharedFetch<{ id: string; name: string }[]>('/api/categories');
// Named after its category, and linked to it, when there is only one
const category = computed(() => options.value.categories.length === 1
  ? flattenCategories(categories.value ?? []).find((row) => row.id === options.value.categories[0]) : undefined);
const title = computed(() => options.value.title || category.value?.name || t('appearance.home.latest'));
const all = computed(() => ({ path: '/torrents', query: category.value ? { categoryId: category.value.id } : {} }));

// Posters per row on a wide, medium and narrow page
const columns = computed(() => (options.value.shape === 'wide'
  ? { small: [5, 3, 2], medium: [4, 2, 1], large: [3, 2, 1] }
  : { small: [8, 4, 3], medium: [6, 3, 2], large: [4, 2, 1] })[options.value.size]);
const gaps = { small: '8px', normal: 'clamp(12px,1.45cqw,32px)', large: 'clamp(18px,2.6cqw,52px)' };

// ---- Movement: stops under the pointer, with the keyboard inside, with the
// button, and never starts for members who asked for less motion
const pace = { slow: 9, normal: 6, fast: 3.5 };
const list = ref<HTMLElement>();
const overflow = ref(false);
const pointed = ref(false);
const focused = ref(false);
const held = computed(() => pointed.value || focused.value);
const playing = ref(true);
const calm = ref(false);
const marquee = computed(() => options.value.scroll === 'marquee' && !calm.value);
const moving = computed(() => (marquee.value || (options.value.scroll === 'auto' && overflow.value)) && !calm.value);

function step(by: number) {
  const el = list.value;
  if (!el) return;
  el.scrollBy({ left: (getComputedStyle(el).direction === 'rtl' ? -by : by) * el.clientWidth, behavior: calm.value ? 'instant' : 'smooth' });
}
function advance() {
  const el = list.value;
  if (!el || held.value || !playing.value || document.hidden) return;
  if (Math.abs(el.scrollLeft) + el.clientWidth >= el.scrollWidth - 2) el.scrollTo({ left: 0, behavior: 'smooth' });
  else step(1);
}
onMounted(() => {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const sync = () => { calm.value = motion.matches; };
  sync();
  motion.addEventListener('change', sync);
  onBeforeUnmount(() => motion.removeEventListener('change', sync));
});
watchEffect((cleanup) => {
  if (import.meta.server || options.value.scroll !== 'auto' || !moving.value) return;
  const timer = setInterval(advance, pace[options.value.speed] * 1000);
  cleanup(() => clearInterval(timer));
});
watchEffect((cleanup) => {
  const el = list.value;
  if (!el) return;
  const measure = () => { overflow.value = el.scrollWidth > el.clientWidth + 1; };
  const observer = new ResizeObserver(measure);
  observer.observe(el);
  const stop = watch([shown, options], measure, { flush: 'post' });
  cleanup(() => { observer.disconnect(); stop(); });
});
</script>

<style scoped>
.shelf { --corner:var(--site-corner,14px); --count:var(--wide); padding:0 var(--gutter); font:400 15px/1.5 'Inter',sans-serif }
.shelf-title,.shelf-title a,.arrows,.arrows button { display:flex; align-items:center }
.shelf-title { justify-content:space-between; gap:20px; margin-bottom:18px }
h2 { font:700 clamp(22px,1.95cqw,34px)/1.2 var(--site-title,'Space Grotesk',sans-serif); letter-spacing:-.045em }
.shelf-title a { gap:8px; font-weight:500; font-size:14px; color:rgb(var(--free)) }
.shelf-title a:hover { text-decoration:underline }
.shelf-title .iconify { font-size:17px }
.arrows { gap:10px }
.arrows button { width:32px; height:32px; justify-content:center; border-radius:100%; border:1px solid rgb(var(--line-strong)); background:rgb(var(--surface)); transition:background .25s }
.arrows button:hover { background:rgb(var(--hover)) }
.arrows:dir(rtl) .iconify { transform:scaleX(-1) }

.covers { display:grid; gap:var(--space); grid-auto-flow:column; grid-auto-columns:calc((100% + var(--space)) / var(--count) - var(--space)); overflow-x:auto; scroll-snap-type:x mandatory; scrollbar-width:none; padding-block:6px }
.covers li { scroll-snap-align:start; min-width:0 }
.grid .covers { grid-auto-flow:row; grid-template-columns:repeat(var(--count),minmax(0,1fr)); row-gap:max(18px,var(--space)); overflow:visible }
.marquee .window { display:flex; overflow:hidden }
/* The space after the last poster is part of each copy, so the loop has no jump */
.marquee .covers { flex:none; gap:0; grid-auto-columns:calc((100cqw - 2*var(--gutter) + var(--space)) / var(--count)); overflow:visible; animation:glide linear infinite }
.marquee .covers li { padding-inline-end:var(--space) }
.marquee .covers.paused { animation-play-state:paused }
.marquee .covers:dir(rtl) { animation-name:glide-rtl }
@keyframes glide { to { transform:translateX(-100%) } }
@keyframes glide-rtl { to { transform:translateX(100%) } }

.covers a { display:block; position:relative; transition:transform .25s }
.covers a:focus-visible { outline:2px solid rgb(var(--free)); outline-offset:-2px }
.cover { position:relative; border-radius:var(--corner); overflow:hidden; background:rgb(var(--surface)); aspect-ratio:2/3; transition:box-shadow .25s }
.shape-square .cover { aspect-ratio:1 }
.shape-wide .cover { aspect-ratio:16/9 }
.cover img { display:block; width:100%; height:100%; object-fit:cover; transition:transform .55s cubic-bezier(.2,.8,.2,1) }
.cover b { position:absolute; top:10px; inset-inline-start:10px; padding:4px 7px; border:1px solid #ffffff30; border-radius:5px; color:white; background:#0b0a14a8; backdrop-filter:blur(14px); font-size:11px; font-weight:600; line-height:1.25; letter-spacing:.02em }
.swarm-badge { position:absolute; inset-inline-end:10px; bottom:10px }
.caption .swarm-line { max-width:100%; margin-bottom:6px; font-size:11px; padding:3px 6px }
.caption > :is(strong,span:not(.swarm-line)) { display:block; text-overflow:ellipsis; overflow:hidden; white-space:nowrap }
.caption strong { margin-top:10px; font-weight:600 }
.caption > span:not(.swarm-line) { font-size:13px; color:rgb(var(--ink-2)) }
.wordy .caption > span:not(.swarm-line) { white-space:normal; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical }
.caption-over .caption { position:absolute; inset:auto 0 0; padding:44px 12px 11px; color:white; background:linear-gradient(transparent,#080711eb); border-radius:0 0 var(--corner) var(--corner); pointer-events:none }
.caption-over .caption strong { margin:0 }
.caption-over .caption > span:not(.swarm-line) { color:#ffffffcf }

.fx-zoom a:hover img { transform:scale(1.06) }
.fx-lift a:hover { transform:translateY(-6px) }
.fx-glow a:hover .cover { box-shadow:0 0 0 2px rgb(var(--free)),0 6px 30px rgb(var(--free)/.5) }

@container (max-width:980px) { .shelf { --count:var(--mid) } }
@container (max-width:740px) {
  .shelf { padding-top:20px }
  .shelf-title { margin-bottom:14px; gap:8px; flex-wrap:wrap }
  .shelf-title a { font-size:12px }
  .arrows button { width:36px; height:36px }
  .cover b { font-size:10px; top:6px; inset-inline-start:6px }
  .swarm-badge { font-size:11px; padding:3px 6px; bottom:6px; inset-inline-end:6px }
  .caption strong { font-size:14px }
  .caption > span:not(.swarm-line) { font-size:12px }
}
@container (max-width:520px) { .shelf { --count:var(--narrow) } }
@media (prefers-reduced-motion:reduce) { .covers a,.cover,.cover img { transition:none } }
</style>
