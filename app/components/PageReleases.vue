<template>
  <section class="releases card" :class="{ compact: options.density === 'compact' }">
    <header>
      <h2>{{ title || t('dashboard.latest') }}</h2>
      <Icon name="ph:film-strip" />
    </header>
    <p v-if="!rows.length" class="p-5 text-sm text-text-secondary">{{ t('sitePages.empty') }}</p>
    <ul v-else :class="{ gallery: block.grid }">
      <li v-for="row in rows" :key="row.hash">
        <component :is="preview ? 'div' : NuxtLink" class="release" :prefetch="preview ? undefined : false"
          :to="preview ? undefined : '/torrents/' + row.hash">
          <span class="art" :class="{ fallback: !thumbnail(row) }">
            <img v-if="thumbnail(row)" :src="thumbnail(row)" alt="" loading="lazy" />
            <Icon v-else :name="categoryIcon(row.category ?? undefined)" />
          </span>
          <span class="details">
            <bdi>{{ row.name }}</bdi>
            <small data-allow-mismatch="text">
              <span dir="auto" v-for="fact in options.facts" :key="fact" :class="fact === 'seeders' ? 'text-seed' : ''">{{ detail(row, fact) }}</span>
            </small>
          </span>
        </component>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { NuxtLink } from '#components';
import { categoryIcon, thumbnail } from '~/utils/catalog';
import { formatSize, formatAge } from '~/utils/format';
import { blockOptions } from '~~/shared/utils/homeOptions';
import type { PageBlock, PageRelease } from '~~/shared/utils/sitePages';
const props = defineProps<{ block: PageBlock; rows: PageRelease[]; title: string; preview?: boolean }>();
const { t } = useI18n();
const options = computed(() => blockOptions('latest', props.block.options));
function detail(row: PageRelease, fact: string) {
  switch (fact) {
    case 'seeders': return '↑ ' + row.seeders;
    case 'leechers': return '↓ ' + row.leechers;
    case 'category': return row.category;
    case 'size': return formatSize(row.size);
    case 'age': return formatAge(row.created);
  }
}
</script>

<style scoped>
.releases { container-type:inline-size }
header,.release,small { display:flex; align-items:center; gap:14px }
header { padding:18px 22px; justify-content:space-between; color:var(--site-tone) }
h2 { font:600 1.15rem/1.3 var(--site-title,'Space Grotesk',sans-serif); color:rgb(var(--ink)); overflow-wrap:anywhere }
.release { padding:12px 22px; border-top:1px solid rgb(var(--line)); font-size:.94rem }
.compact .release { padding-block:7px; font-size:.875rem }
.art { width:48px; aspect-ratio:1; border-radius:8px; overflow:hidden; display:grid; place-items:center; flex:none; background:rgb(var(--raised)); color:var(--site-tone); font-size:1.55rem }
img { width:100%; height:100%; object-fit:cover; object-position:70% 40%; min-height:0 }
.details { min-width:0 }
bdi { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; font-weight:500 }
small { gap:3px 12px; flex-wrap:wrap; margin-top:5px; color:rgb(var(--ink-2)); font-size:.8rem }
small span:empty { display:none }
a:hover bdi { color:var(--site-tone); text-decoration:underline }
.gallery { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(158px,100%),1fr)); gap:18px; padding:0 22px 22px }
.gallery .release { flex-direction:column; padding:0; border:0; align-items:stretch; gap:10px }
.gallery .art { width:100%; aspect-ratio:4/5; font-size:2.5rem }
.gallery .fallback { color:#ffffffdb; background:radial-gradient(ellipse at 82% 0%,#398580,transparent 76%),#0a1f33 }
.gallery li:nth-child(3n+2) .fallback { background:radial-gradient(ellipse at 82% 0%,#806899,transparent 76%),#211e36 }
.gallery li:nth-child(3n) .fallback { background:radial-gradient(ellipse at 82% 0%,#bb7854,transparent 76%),#321f32 }
@container (min-width:431px) and (max-width:739px) { .gallery { grid-template-columns:repeat(3,minmax(0,1fr)) } }
@container (min-width:740px) { .gallery { grid-template-columns:repeat(6,minmax(0,1fr)) } }
@container (max-width:430px) { .gallery { grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; padding-inline:14px } }
</style>
