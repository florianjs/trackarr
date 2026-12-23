<template>
  <section v-if="categories?.length">
    <h2 v-if="options.heading">{{ options.title || t('admin.nav.categories.label') }}</h2>
    <nav :class="options.look" :style="{ gap: { small: '6px', normal: '12px', large: '22px' }[options.gap] }" :aria-label="t('admin.nav.categories.label')">
      <NuxtLink v-for="cat in categories" :key="cat.id" :to="{ path: '/torrents', query: { categoryId: cat.id } }"
        class="border border-border bg-bg-secondary hover:bg-bg-hover font-medium">
        <Icon v-if="options.icons" :name="categoryIcon(cat.name)" class="text-free" />{{ cat.name }}
      </NuxtLink>
    </nav>
  </section>
</template>
<script setup lang="ts">
import { categoryIcon } from '~/utils/catalog';
import type { BlockOptions } from '~~/shared/utils/homeOptions';
defineProps<{ options: BlockOptions<'categories'> }>();
const { t } = useI18n();
const { data: categories } = await useSharedFetch<{ id:string; name:string }[]>('/api/categories');
</script>
<style scoped>
h2 { font:700 clamp(22px,2.1cqw,34px)/1.2 var(--site-title,'Space Grotesk',sans-serif); letter-spacing:-.04em; margin-bottom:16px }
nav { display:flex; flex-wrap:wrap }
a { display:flex; align-items:center; gap:12px; border-radius:12px }
.cards a { flex-grow:1; padding:16px }
.iconify { font-size:24px }
.tiles { display:grid; grid-template-columns:repeat(auto-fill,minmax(130px,1fr)) }
.tiles a { flex-direction:column; justify-content:center; gap:10px; min-height:110px; padding:14px; text-align:center; border-radius:var(--site-corner,14px) }
.tiles .iconify { font-size:34px }
.pills a { gap:8px; padding:7px 15px; border-radius:99px; font-size:14px }
.pills .iconify { font-size:17px }
</style>
