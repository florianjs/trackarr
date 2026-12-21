<template>
  <HomeShowcase v-if="kind==='shelf' && films.length" part="shelf" :home="home" :films="films" :slides="[]" />
  <section v-else-if="kind!=='shelf' && picks.length" class="collection">
    <h2>{{ kind==='uhd' ? '4K · Ultra HD' : t('admin.layout.'+kind) }}</h2>
    <div :class="kind">
      <NuxtLink v-for="film in picks" :key="film.href" :to="film.href!">
        <img :src="film.backdrop || film.image" alt="" loading="lazy" />
        <div>
          <strong>{{ film.name }}</strong>
          <p v-if="kind==='discovery' && film.description">{{ film.description }}</p>
          <small>{{ [film.quality, ...film.details].filter(Boolean).join(' · ') }}</small>
        </div>
      </NuxtLink>
    </div>
  </section>
</template>
<script setup lang="ts">
import { posterFilms, type HomePoster } from '~/utils/home';
import type { HomeSettings } from '~~/shared/utils/appearance';
const props = defineProps<{posters?:HomePoster[]; kind:'shelf'|'mosaic'|'uhd'|'discovery'; home:HomeSettings}>();
const { t } = useI18n();
const preview = props.posters ? null : await useFetch<HomePoster[]>('/api/posters/latest', {key:'home:latest'});
const films = computed(() => posterFilms((props.posters ?? preview?.data.value ?? []).slice(0,24)));
const day = useState('home-pick-day', () => Math.floor(Date.now()/86400000));
const picks = computed(() => {
  const rows = films.value;
  if (!rows.length) return [];
  if (props.kind==='uhd') return rows.filter(r => /^(2160p|4k)$/i.test(r.quality ?? '')).slice(0,6);
  if (props.kind==='discovery') return [rows[day.value % rows.length]!];
  return rows.slice(0,5);
});
</script>
<style scoped>
.collection { container-type:inline-size }
h2 { font:700 clamp(22px,2.1cqw,34px)/1.2 'Space Grotesk',sans-serif; letter-spacing:-.04em; margin-bottom:16px }
.mosaic,.uhd { display:grid; gap:14px; grid-template-columns:repeat(4,minmax(0,1fr)); grid-auto-rows:clamp(150px,13cqw,260px) }
.mosaic a:first-child { grid-column:span 2; grid-row:span 2; font-size:clamp(24px,3cqw,48px) }
.uhd { grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr)) }
.uhd a { border-inline-start:3px solid rgb(var(--free)) }
a { isolation:isolate; display:flex; align-items:flex-end; position:relative; overflow:hidden; padding:18px; border-radius:14px; color:white; background:#10121c }
img,a:after { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:-1 }
a:after { content:''; background:linear-gradient(transparent 8%,#060814ed) }
a:hover img { filter:brightness(1.2) }
strong,small { display:block; line-height:1.15; overflow-wrap:anywhere }
small { opacity:.8; font-weight:400; line-height:1.5; margin-top:6px; font-size:13px }
.discovery a { min-height:clamp(280px,25cqw,500px); align-items:center; padding:5cqw }
.discovery a:after { background:linear-gradient(90deg,#090a15f2 4%,#090a1599 65%,#090a1533) }
.discovery strong { font:700 clamp(30px,4cqw,64px)/1.05 'Space Grotesk',sans-serif }
.discovery p { margin:18px 0; max-width:52ch; display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; overflow:hidden }
@container(max-width:740px) { .mosaic { grid-template-columns:repeat(2,minmax(0,1fr)) } .mosaic a:first-child { grid-row:span 1 } }
</style>
