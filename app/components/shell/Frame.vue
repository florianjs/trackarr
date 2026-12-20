<template>
  <ShellAppSidebar
    :open="sidebarOpen" :branding="branding" :preview="preview"
    @close="sidebarOpen = false" @preview="(path, label) => emit('preview', path, label)"
  />

  <div class="app-content lg:ps-60 min-h-screen flex flex-col">
    <header
      class="app-bar sticky top-0 z-20 h-14 shrink-0 flex items-center gap-3 px-4 sm:px-6 border-b border-border bg-bg-primary/90 backdrop-blur"
      :class="resolveHeader(home)"
    >
      <button
        type="button"
        class="p-1.5 -ms-1.5 rounded btn-ghost lg:hidden"
        :aria-label="t('shell.menu.open')"
        :aria-controls="preview ? 'preview-sidebar' : 'app-sidebar'"
        :aria-expanded="sidebarOpen"
        @click="sidebarOpen = true"
      >
        <Icon name="ph:list" class="block text-lg" />
      </button>

      <!-- Search opens the command palette (⌘K or /) -->
      <button
        type="button"
        class="flex-1 min-w-0 max-w-md flex items-center gap-2.5 h-9 px-3 rounded border border-border bg-bg-secondary text-sm text-text-muted hover:border-border-hover transition-colors"
        :class="{ 'compact-search': hasStats }"
        @click="emit('search')"
      >
        <Icon name="ph:magnifying-glass" aria-hidden="true" />
        <span class="truncate">
          <span class="sm:hidden">{{ t('shell.search.trigger') }}</span>
          <span class="hidden sm:inline">{{ t('shell.search.placeholder') }}</span>
        </span>
        <kbd class="hidden md:block ms-auto text-2xs num border border-border rounded px-1.5 py-0.5">{{ shortcut }}</kbd>
      </button>

      <HomeSiteStats v-if="hasStats" compact />
      <div class="ms-auto flex items-center gap-2 sm:gap-4">
        <slot name="tools" />
      </div>
    </header>
    <slot />
  </div>
</template>

<script setup lang="ts">
import { resolveHeader, type HomeSettings } from '~~/shared/utils/appearance';
import type { HomeBranding } from '~/utils/home';

const props = defineProps<{
  home: HomeSettings;
  branding: HomeBranding | null;
  preview?: boolean;
}>();
const emit = defineEmits<{ search: []; preview: [path: string, label: string] }>();
const { t } = useI18n();
const route = useRoute();
const hasStats = computed(() => props.home.design !== 'classic');
const sidebarOpen = ref(false);
watch(() => route.fullPath, () => (sidebarOpen.value = false));

const shortcut = ref('Ctrl K');
onMounted(() => {
  if (/Mac|iPhone|iPad/.test(navigator.platform)) shortcut.value = '⌘K';
});
</script>

<style scoped>
@media(min-width:1200px) {
  .compact-search { flex:0 1 clamp(185px,24vw,448px) }
}
@media(max-width:1199px) {
  .app-bar :deep(.site-stats) { flex:0 0 36px; margin-inline-start:auto }
  .app-bar :deep(.site-stats) + div { margin-inline-start:0 }
}

.app-bar.solid {
  background:rgb(var(--surface));
  backdrop-filter:none;
}
.app-bar.glass, .app-bar.floating {
  background:rgb(var(--bg) / .77);
  backdrop-filter:blur(24px) saturate(135%);
  border-color:rgb(var(--ink) / .12);
}
.app-bar.floating {
  top:12px;
  margin:12px var(--gutter) 0;
  border-width:1px;
  border-radius:18px;
  box-shadow:0 6px 24px rgb(0 0 0 / .1), inset 0 1px rgb(255 255 255 / .08);
}
.app-bar.glass > button:last-of-type, .app-bar.floating > button:last-of-type {
  border-radius:24px;
  background:rgb(var(--surface) / .68);
}
</style>
