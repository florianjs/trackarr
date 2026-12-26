<template>
  <div v-if="block || preview || failed" class="min-w-0">
    <PluginPoll v-if="block?.config.id === 'polls'" :key="block.revision" :config="block.config" :results="block.results"
      :busy="busy" :preview="preview" @vote="vote" />
    <PluginGuide v-else-if="block?.config.id === 'guides' && block.config.home" :article="block.config.home" :preview="preview" />
    <PluginCountdown v-else-if="block?.config.id === 'countdown'" :config="block.config" @expired="refresh()" />
    <p v-else-if="preview && !failed" class="card p-5">{{ t('plugins.unavailable') }}</p>
    <p v-if="failed" role="alert" class="text-sm p-3">{{ t(voteError ? 'plugins.failed' : 'plugins.blockFailed') }}
      <button class="underline" @click="retry">{{ t('common.refresh') }}</button>
    </p>
  </div>
</template>

<script setup lang="ts">
import type { PluginBlocks, PluginPreview, StoredPluginId } from '~~/shared/utils/sitePlugins';
const props = defineProps<{ id: StoredPluginId; preview?: boolean }>();
const { t } = useI18n();
const loadPreview = usePageLoader<PluginPreview>('/api/admin/plugins/preview?audience=member');
const { data, refresh, error } = await useAsyncData(
  props.preview ? 'editor-plugins' : 'member-plugins',
  props.preview ? async (app, ctx) => (await loadPreview(app, ctx)).blocks : usePageLoader<PluginBlocks>('/api/plugins'),
);
const block = computed(() => data.value?.[props.id]);
const busy = ref(false);
const voteError = ref(false);
const failed = computed(() => error.value || voteError.value || data.value?.failed?.includes(props.id));
async function retry() {
  voteError.value = false;
  await refresh();
}
async function vote(choice: number) {
  if (busy.value || props.preview || block.value?.config.id !== 'polls') return;
  busy.value = true;
  voteError.value = false;
  try {
    data.value = await $fetch<PluginBlocks>('/api/plugins/vote', {
      method: 'POST', body: { choice, revision: block.value.revision },
    });
  } catch {
    voteError.value = true;
    await refresh();
  } finally { busy.value = false; }
}
</script>
