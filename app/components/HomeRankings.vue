<template>
  <div v-if="entries.length" class="rankings" :class="[design, 'size-' + options.size, { covers: cover, numbered: options.numbers }]"
    :style="{ '--room': ROOM[options.gap], '--cover': cover && cover + 'px' }">
    <section v-if="!panorama">
      <header v-if="options.heading">
        <h2>{{ options.title || t(kind === 'downloads' ? 'appearance.home.downloads' : 'appearance.home.discussed') }}</h2>
        <span>{{ t('appearance.home.scope') }}</span>
      </header>
      <ol class="charts">
        <li v-for="({ film, count }, index) in entries" :key="film.href">
          <NuxtLink :to="film.href!" class="rank">
            <b v-if="options.numbers" aria-hidden="true">{{ (index + 1).toLocaleString(locale) }}</b>
            <img v-if="options.posters" loading="lazy" :src="film.image" alt="" />
            <div>
              <strong>{{ film.name }}</strong>
              <span v-if="options.score"><Icon :name="symbol" />{{ count.toLocaleString(locale) }}</span>
              <HomeSwarm class="swarm-line" :info="film.info" :facts="options.facts" />
            </div>
          </NuxtLink>
        </li>
      </ol>
    </section>
    <section v-else>
      <header v-if="options.heading">
        <h2>{{ options.title || t(kind === 'downloads' ? 'appearance.home.downloads' : 'appearance.home.discussed') }}</h2>
        <span>{{ t('appearance.home.scope') }}</span>
      </header>
      <ul class="discussions">
        <li v-for="{ film, count } in entries" :key="film.href">
          <NuxtLink :to="film.href!" class="story">
            <img loading="lazy" :src="film.backdrop || film.image" alt="" />
            <span v-if="options.score"><Icon :name="symbol" />{{ count.toLocaleString(locale) }}</span>
            <strong>{{ film.name }}</strong>
            <HomeSwarm class="swarm-badge" :info="film.info" :facts="options.facts" />
          </NuxtLink>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { posterFilms, type HomePosters } from '~/utils/home';
import { COVERS, type BlockOptions } from '~~/shared/utils/homeOptions';
import type { HomeSettings } from '~~/shared/utils/appearance';

type Rankings = NonNullable<HomePosters['rankings']>;
const props = defineProps<{ rankings?: Rankings; preview?: boolean; kind: 'downloads'|'comments'; panorama?: boolean; design: HomeSettings['design']; options: BlockOptions<'downloads'> }>();
const { t, locale } = useI18n();
// Rendered on the server too: the session goes with the request
const request = useRequestFetch();
const preview = props.rankings ? null : await useAsyncData('home:rankings:' + props.kind,
  () => props.preview && props.options.categories.length
    ? request<Rankings>('/api/admin/appearance/selection', { method: 'POST', body: { categories: props.options.categories, list: 'rankings' } })
    : request<Rankings>('/api/posters/rankings'),
  { watch: [() => props.options.categories.join()] });

const ROOM = { small: '8px 1cqw', normal: '16px 2cqw', large: '28px 3.4cqw' };
const cover = computed(() => props.options.posters ? COVERS[props.options.cover] : undefined);
const data = computed(() => props.rankings ?? preview?.data.value);
const symbol = computed(() => props.kind === 'downloads' ? 'ph:download-simple-bold' : 'ph:chat-circle-dots-fill');
const entries = computed(() => data.value?.[props.kind].slice(0, props.options.count).flatMap(row =>
  posterFilms([row]).map(film => ({ film, count: row[props.kind] }))) ?? []);
</script>

<style scoped>
.rankings { container-type:inline-size; display:grid; gap:32px; padding-block:8px }
header { display:flex; flex-wrap:wrap; align-items:baseline; gap:6px 16px; margin-bottom:16px }
h2 { font:700 clamp(22px,2.1cqw,34px)/1.2 var(--site-title,'Space Grotesk',sans-serif); letter-spacing:-.04em }
header span { color:rgb(var(--ink-2)); font-size:12px }
.charts,.discussions { display:grid; grid-template-columns:repeat(var(--per-row,3),minmax(0,1fr)); gap:var(--room) }
.size-small { --per-row:4 }
.size-large { --per-row:2 }
.size-small .rank b { font-size:52px }
.size-small .rank img { width:clamp(40px,4cqw,60px) }
.size-large .rank img { width:clamp(72px,9cqw,130px) }
.rank { display:flex; align-items:center; gap:14px; padding-block:6px; border-bottom:1px solid rgb(var(--line)) }
.rank b { font:700 72px/1 var(--site-title,'Space Grotesk',sans-serif); letter-spacing:-.09em; color:rgb(var(--free)/.16); -webkit-text-stroke:1px rgb(var(--free)/.85); width:.65em; transition:color .25s }
.rank img { width:clamp(56px,6cqw,88px); aspect-ratio:2/3; object-fit:cover; border-radius:8px }
.rank div { min-width:0 }
strong { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-size:clamp(16px,1.4cqw,22px) }
.rank div > span:not(.swarm-line),.story > span:not(.swarm-badge) { display:inline-flex; align-items:center; gap:6px; font-variant-numeric:tabular-nums; font-size:14px }
.rank div > span:not(.swarm-line) { margin-top:5px; color:rgb(var(--free)) }
.rank:is(:hover,:focus-visible) b { color:rgb(var(--free)) }
.story { isolation:isolate; display:flex; flex-direction:column; align-items:flex-start; justify-content:space-between; position:relative; overflow:hidden; aspect-ratio:2/1; padding:16px; border-radius:var(--site-corner,16px); color:white; background:#14151b }
.story img,.story:after { position:absolute; inset:0; width:100%; height:100%; z-index:-1; object-fit:cover; transition:transform .55s }
.story:after { content:''; background:linear-gradient(transparent 25%,#080712e6) }
.story:is(:hover,:focus-visible) img { transform:scale(1.055) }
.story strong { max-width:100%; font-size:clamp(20px,2cqw,32px); line-height:1.15 }
.swarm-badge { position:absolute; top:16px; inset-inline-end:16px }
.swarm-line { margin-top:6px; margin-inline-end:8px }
.story > span:not(.swarm-badge) { padding:4px 10px; border-radius:30px; border:1px solid #fff4; background:#0007; backdrop-filter:blur(14px) }
.editorial h2,.editorial strong { font-family:'Source Serif 4',serif; font-weight:500 }
.editorial .story,.editorial .rank img { border-radius:0 }
.crystal .rank { padding:12px; border:1px solid rgb(var(--ink)/.12); border-radius:18px; background:linear-gradient(115deg,rgb(var(--free)/.1),rgb(var(--surface)/.5)) }
.gallery .story { aspect-ratio:1.55 }
.classic h2 { font-family:inherit; font-weight:500; font-size:16px; letter-spacing:0 }
.classic .rank b { font-size:36px }
.classic .rank img { width:42px }
@container (max-width:880px) { .charts { grid-template-columns:repeat(2,minmax(0,1fr)) } .story { aspect-ratio:1.4; padding:12px } }
@container (max-width:650px) {
  .rank { gap:7px; flex-wrap:wrap; align-content:start; height:100% }
  .rank b { font-size:48px }
  .rank div { flex-basis:100% }
  .rank img { width:46px }
  .discussions { grid-template-columns:minmax(0,1fr) }
  .story,.gallery .story { aspect-ratio:2.6 }
}
/* A chosen poster size: the title goes below when no room is left beside it */
.covers .rank { flex-wrap:wrap; align-content:start }
.covers .rank img { width:var(--cover); max-width:calc(100% - var(--number,0px)) }
.covers .rank div { flex:1 1 170px }
.numbered { --number:64px }
@container (max-width:650px) { .numbered .rank { --number:40px } .covers .rank div { flex-basis:100% } }
@media (prefers-reduced-motion:reduce) { .story img,.rank b { transition:none } .story:is(:hover,:focus-visible) img { transform:none } }
</style>
