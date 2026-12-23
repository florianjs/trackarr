<template>
  <ShellMenuLink :item="linkItem(link)" :title="link.label" :aria-label="link.label"
    class="hidden md:flex items-center gap-2 shrink-0 h-9 px-2.5 rounded-lg text-sm text-text-secondary hover:text-text-primary hover:bg-bg-hover">
    <Icon :name="link.icon" class="text-base" /><span class="hidden 2xl:inline max-w-[9rem] truncate">{{ link.label }}</span>
  </ShellMenuLink>
</template>

<script setup lang="ts">
import type { MenuLink } from '~~/shared/utils/siteLayout';
import { linkItem } from '~/composables/useSiteMenu';

defineProps<{ link: MenuLink }>();
</script>
