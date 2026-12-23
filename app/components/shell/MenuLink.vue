<template>
  <NuxtLink
    :to="item.to"
    :external="item.external"
    :target="item.external ? '_blank' : undefined"
    :rel="item.external ? 'noopener noreferrer' : undefined"
    prefetch-on="interaction"
  >
    <slot />
  </NuxtLink>
</template>

<script setup lang="ts">
import type { MenuItem } from '~/composables/useSiteMenu';

// Admin links to other sites open in a new tab, without telling them where from
defineProps<{ item: Pick<MenuItem, 'to' | 'external'> }>();
</script>
