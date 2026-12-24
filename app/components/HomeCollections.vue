<template>
  <HomeShelf v-if="isShelf(kind) && films.length" :films="films" :stored="stored" />
  <section v-else-if="!isShelf(kind) && picks.length" class="collection" :class="['tall-' + look.height, 'fx-' + look.hover]" :style="{ '--room': room }">
    <h2 v-if="look.heading">{{ look.title || (kind==='uhd' ? '4K · Ultra HD' : t('admin.layout.'+kind)) }}</h2>
    <div :class="[kind, 'lead-' + lead, 'size-' + size]">
      <NuxtLink v-for="film in picks" :key="film.href" :to="film.href!">
        <img :src="film.backdrop || film.image" alt="" loading="lazy" />
        <HomeSwarm class="swarm-badge" :info="film.info" :facts="look.facts" />
        <div>
          <strong>{{ film.name }}</strong>
          <p v-if="kind==='discovery' && film.description && options.discovery.description">{{ film.description }}</p>
          <small v-if="facts(film)" data-allow-mismatch="text">{{ facts(film) }}</small>
        </div>
      </NuxtLink>
    </div>
  </section>
</template>
<script setup lang="ts">
import { filmBadge, filmFacts, posterFilms, type HomeFilm, type HomePoster } from '~/utils/home';
import { blockOptions, isShelf, type Shelf, type StoredOptions } from '~~/shared/utils/homeOptions';

const props = defineProps<{ posters?: HomePoster[]; filtered?: boolean; preview?: boolean; kind: Shelf | 'mosaic' | 'uhd' | 'discovery'; stored?: StoredOptions }>();
const { t } = useI18n();
const options = computed(() => ({
  shelf: blockOptions('shelf', props.stored), mosaic: blockOptions('mosaic', props.stored),
  discovery: blockOptions('discovery', props.stored), uhd: blockOptions('uhd', props.stored),
}));
const look = computed(() => options.value[isShelf(props.kind) ? 'mosaic' : props.kind]);
const lead = computed(() => options.value.mosaic.lead);
const size = computed(() => options.value.uhd.size);
const room = computed(() => ({ small: '6px', normal: '14px', large: '26px' })[options.value[props.kind === 'uhd' ? 'uhd' : 'mosaic'].gap]);
const facts = (film: HomeFilm) => [filmBadge(film, look.value.facts), ...filmFacts(film, look.value.facts)].filter(Boolean).join(' · ');

const categories = computed(() => blockOptions(props.kind, props.stored).categories);
// The editor tries categories that are not saved yet. For members the page brings the lists.
// Rendered on the server too: the session goes with the request
const request = useRequestFetch();
const fetched = props.posters ? null : await useAsyncData('home:posters:' + props.kind,
  () => props.preview && categories.value.length
    ? request<HomePoster[]>('/api/admin/appearance/selection', { method: 'POST', body: { categories: categories.value, list: 'posters' } })
    : request<HomePoster[]>('/api/posters/latest', { query: { swarm: 1 } }),
  { watch: [() => categories.value.join()] });
// A tab opened before the categories were chosen has no list for them: better nothing than the wrong posters
const missing = computed(() => categories.value.length > 0 && !props.preview && !props.filtered);
const films = computed(() => missing.value ? [] : posterFilms((props.posters ?? fetched?.data.value ?? []).slice(0, 24)));
const day = useState('home-pick-day', () => Math.floor(Date.now()/86400000));
const picks = computed(() => {
  const rows = films.value;
  if (!rows.length) return [];
  if (props.kind==='uhd') return rows.filter(r => /^(2160p|4k)$/i.test(r.quality ?? '')).slice(0, options.value.uhd.count);
  if (props.kind==='discovery') return [rows[day.value % rows.length]!];
  return rows.slice(0, options.value.mosaic.count);
});
</script>
<style scoped>
.collection { container-type:inline-size; --row:clamp(150px,13cqw,260px) }
.tall-small { --row:clamp(110px,9cqw,180px) }
.tall-large { --row:clamp(200px,18cqw,360px) }
h2 { font:700 clamp(22px,2.1cqw,34px)/1.2 var(--site-title,'Space Grotesk',sans-serif); letter-spacing:-.04em; margin-bottom:16px }
.mosaic,.uhd { display:grid; gap:var(--room); grid-template-columns:repeat(4,minmax(0,1fr)); grid-auto-rows:var(--row) }
.mosaic:not(.lead-even) a:first-child { grid-column:span 2; grid-row:span 2; font-size:clamp(24px,3cqw,48px) }
.mosaic.lead-end a:first-child { grid-area:1/3/3/5 }
.uhd { grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr)) }
.uhd.size-small { grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr)) }
.uhd.size-large { grid-template-columns:repeat(auto-fit,minmax(min(100%,430px),1fr)) }
.uhd a { border-inline-start:3px solid rgb(var(--free)) }
a { isolation:isolate; display:flex; align-items:flex-end; position:relative; overflow:hidden; padding:18px; border-radius:var(--site-corner,14px); color:white; background:#10121c; transition:transform .25s,box-shadow .25s }
img,a:after { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:-1 }
img { transition:transform .55s }
a:after { content:''; background:linear-gradient(transparent 8%,#060814ed) }
/* On the plate above the title: free of it whatever the size */
.swarm-badge { position:absolute; top:12px; inset-inline-end:12px }
.fx-bright a:hover img { filter:brightness(1.2) }
.fx-zoom a:hover img { transform:scale(1.05) }
.fx-lift a:hover { transform:translateY(-5px) }
.fx-glow a:hover { box-shadow:0 0 0 2px rgb(var(--free)),0 6px 30px rgb(var(--free)/.45) }
strong,small { display:block; line-height:1.15; overflow-wrap:anywhere }
small { opacity:.8; font-weight:400; line-height:1.5; margin-top:6px; font-size:13px }
.discovery a { min-height:clamp(280px,25cqw,500px); align-items:center; padding:5cqw }
.tall-small .discovery a { min-height:clamp(200px,17cqw,330px) }
.tall-large .discovery a { min-height:clamp(380px,36cqw,700px) }
.discovery a:after { background:linear-gradient(90deg,#090a15f2 4%,#090a1599 65%,#090a1533) }
.discovery strong { font:700 clamp(30px,4cqw,64px)/1.05 var(--site-title,'Space Grotesk',sans-serif) }
.discovery p { margin:18px 0; max-width:52ch; display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; overflow:hidden }
@container(max-width:740px) {
  .mosaic { grid-template-columns:repeat(2,minmax(0,1fr)) }
  .mosaic:not(.lead-even) a:first-child { grid-area:auto/span 2 }
}
@media(prefers-reduced-motion:reduce) { a,img { transition:none } }
</style>
