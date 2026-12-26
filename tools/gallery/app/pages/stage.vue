<template>
  <main class="stage" :data-example="`${plugin}/${state}`">
    <Suspense>
      <SitePage v-if="example?.page" :view="example.page(Date.now())" />
      <Shoutbox v-else-if="plugin === 'shoutbox'" />
      <MemberQuestCard v-else-if="plugin === 'quests'" class="member-page" />
      <PluginSponsor v-else-if="example?.sponsor" :creative="example.sponsor(Date.now())" />
      <SitePluginBlock v-else-if="isStoredPlugin(plugin)" :id="plugin" />
      <p v-else>Unknown example.</p>
      <template #fallback><p data-waiting>Waiting for data: the site keeps the previous page meanwhile.</p></template>
    </Suspense>
    <p v-if="example?.note" class="note">{{ example.note }}</p>
  </main>
</template>

<script setup lang="ts">
import { isStoredPlugin } from '../../../../shared/utils/sitePlugins';
import { exampleOf, stageOptions } from '../utils/examples';

const { plugin, state } = stageOptions(window.location.search);
const example = exampleOf(plugin, state);
// Full pages of the site open at their own address
if (example?.path) await navigateTo(example.path, { replace: true });
</script>

<style scoped>
.stage { max-width:1100px; margin:auto; padding:clamp(12px,3vw,32px) }
.note { margin-top:16px; font-size:12px; color:rgb(var(--ink-2)) }
</style>
