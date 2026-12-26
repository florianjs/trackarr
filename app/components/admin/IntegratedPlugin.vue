<template>
  <section class="card" :data-plugin="id">
    <AdminPluginHeader :id="id" configured :enabled="state.available && state.enabled"
      :busy="saving || pending || !state.available" @toggle="toggle">
      <template #info>
        <span v-if="!state.available && id === 'shoutbox'" class="text-warning">{{ t('common.demoChat') }}</span>
        <NuxtLink v-else-if="!state.available" class="text-warning underline" to="/admin/trophies">
          {{ t('plugins.needsTrophies') }} ↗
        </NuxtLink>
        <span v-else-if="state.rewards" class="text-text-secondary">
          {{ t('quests.mode') }} · {{ t(state.rewards === 'full' ? 'quests.modeFull' : 'quests.modeTrophiesOnly') }}
        </span>
      </template>
      <NuxtLink v-if="state.available || id === 'quests'" class="btn btn-secondary" :to="SITE_PLUGINS[id].path">
        {{ t('common.edit') }} <Icon name="ph:arrow-up-right" />
      </NuxtLink>
    </AdminPluginHeader>
    <p v-if="failed" class="px-5 pb-4 text-danger" role="alert">
      {{ t(failed) }} <button class="underline" @click="reload">{{ t('common.refresh') }}</button>
    </p>
  </section>
</template>

<script setup lang="ts">
import { SITE_PLUGINS, type IntegratedPluginState } from '~~/shared/utils/sitePlugins';
const props = defineProps<{ state: IntegratedPluginState; pending: boolean }>();
const emit = defineEmits<{ reload: [] }>();
const { t } = useI18n();
const id = computed(() => props.state.config.id);
const saving = ref(false);
const failed = ref('');

function reload() {
  failed.value = '';
  emit('reload');
}

async function toggle(enabled: boolean) {
  if (saving.value || !props.state.available) return;
  if (!enabled && !window.confirm(t(id.value === 'quests' ? 'plugins.pauseQuests' : 'plugins.pauseChat'))) return;
  saving.value = true;
  try {
    if (id.value === 'shoutbox') {
      await $fetch('/api/admin/shoutbox/settings', { method: 'PUT', body: { enabled, previous: { enabled: props.state.enabled } } });
    } else {
      await $fetch('/api/admin/quests/settings', { method: 'PUT', body: { enabled, expectedMode: props.state.mode } });
    }
    await refreshNuxtData('shared:/api/branding');
    reload();
  } catch (error) {
    failed.value = (error as { statusCode?: number }).statusCode === 409 ? 'plugins.conflict' : 'plugins.failed';
  } finally {
    saving.value = false;
  }
}
</script>
