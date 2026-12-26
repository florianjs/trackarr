<template>
  <header class="flex flex-wrap items-center gap-4 p-5">
    <span class="symbol"><Icon :name="'ph:' + item.icon" /></span>
    <div class="flex-1 min-w-[160px]">
      <h2 class="font-semibold text-lg">{{ t(item.title) }}</h2>
      <p class="text-sm text-text-secondary leading-relaxed max-w-prose">{{ t(item.hint) }}</p>
      <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <slot name="info" />
        <NuxtLink v-if="id === 'sponsor'" class="text-free hover:underline" to="/admin/pages">{{ t('sitePages.nav.label') }} ↗</NuxtLink>
        <NuxtLink v-else-if="configured && item.blocks.length" class="text-free hover:underline" to="/admin/editor">
          {{ t(placed ? 'plugins.placed' : 'plugins.place') }} ↗
        </NuxtLink>
      </div>
    </div>
    <div class="actions">
      <slot />
      <span class="text-sm" :class="enabled ? 'text-seed' : 'text-text-muted'">{{ t(enabled ? 'common.enabled' : 'common.disabled') }}</span>
      <ToggleSwitch :aria-label="t(item.title)" :model-value="enabled" :disabled="!configured || busy" @update:model-value="emit('toggle', $event)" />
    </div>
  </header>
</template>

<script setup lang="ts">
import { homeSections } from '~~/shared/utils/appearance';
import { SITE_PLUGINS, type PluginId } from '~~/shared/utils/sitePlugins';
const props = defineProps<{ id: PluginId; configured: boolean; enabled: boolean; busy: boolean }>();
const emit = defineEmits<{ toggle: [enabled: boolean] }>();
const { t } = useI18n();
const appearance = useAppearance();
const item = computed(() => SITE_PLUGINS[props.id]);
const placed = computed(() => homeSections(appearance.value.home).some(block => block.id === props.id && block.visible));
</script>

<style scoped>
.symbol { display:grid; place-items:center; width:48px; height:48px; border-radius:14px; color:var(--site-tone); background:color-mix(in srgb,var(--site-tone) 10%,transparent); font-size:26px }
.actions { display:flex; flex-wrap:wrap; align-items:center; gap:1rem }
@media (max-width:640px) {
  .actions { width:100%; gap:.75rem }
  .actions > span { margin-inline-start:auto }
}
</style>
