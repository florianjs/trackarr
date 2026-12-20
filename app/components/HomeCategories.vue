<template>
  <nav v-if="categories?.length" class="flex flex-wrap gap-3" :aria-label="t('admin.nav.categories.label')">
    <NuxtLink v-for="cat in categories" :key="cat.id" :to="{path:'/torrents',query:{categoryId:cat.id}}"
      class="flex gap-3 items-center grow rounded-xl border border-border bg-bg-secondary hover:bg-bg-hover p-4 font-medium">
      <Icon :name="categoryIcon(cat.name)" class="text-free text-2xl" />{{ cat.name }}
    </NuxtLink>
  </nav>
</template>
<script setup lang="ts">
import { categoryIcon } from '~/utils/catalog';
const { t } = useI18n();
const { data: categories } = await useSharedFetch<{ id:string; name:string }[]>('/api/categories');
</script>
