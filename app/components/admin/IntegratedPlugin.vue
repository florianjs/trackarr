<template>
  <section class="card" :data-plugin="id">
    <AdminPluginHeader :id="id" configured :enabled="state.enabled && (state.available || canPause)"
      :busy="saving || pending || (!state.available && !canPause)" @toggle="toggle">
      <template #info>
        <span v-if="!state.available && id === 'shoutbox'" class="text-warning">{{ t('common.demoChat') }}</span>
        <NuxtLink v-else-if="!state.available && id === 'quests'" class="text-warning underline" to="/admin/trophies">
          {{ t('plugins.needsTrophies') }} ↗
        </NuxtLink>
        <span v-else-if="state.rewards" class="text-text-secondary">
          {{ t('quests.mode') }} · {{ t(state.rewards === 'full' ? 'quests.modeFull' : 'quests.modeTrophiesOnly') }}
        </span>
        <span v-if="state.reason" class="inline-flex items-center gap-1 text-warning">
          <Icon name="ph:warning-circle" class="shrink-0" aria-hidden="true" />
          {{ reason }}
        </span>
        <span v-if="state.artworkPaused" class="inline-flex items-center gap-1 text-warning" :title="t('enrichment.scanStatus.pausedDescription')">
          <Icon name="ph:pause" class="shrink-0" aria-hidden="true" />
          {{ t('enrichment.scanStatus.states.paused') }}
        </span>
        <template v-if="state.artwork">
          <span v-if="state.artwork.posters" class="format"><Icon name="ph:rectangle" class="rotate-90" />{{ t('plugins.posters') }}</span>
          <span v-if="state.artwork.banners" class="format"><Icon name="ph:rectangle" />{{ t('plugins.banners') }}</span>
        </template>
      </template>
      <NuxtLink v-if="id === 'watchlist' ? state.enabled : id !== 'shoutbox' || state.available"
        class="btn btn-secondary" :to="SITE_PLUGINS[id].path">
        {{ t(id === 'watchlist' ? 'watchlist.title' : state.reason ? 'plugins.setup' : 'common.edit') }} <Icon name="ph:arrow-up-right" />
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
const canPause = computed(() => props.state.enabled && (id.value === 'telegram' || id.value === 'artwork'));
const reason = computed(() => {
  switch (props.state.reason) {
    case 'demo': return t('plugins.demo');
    case 'token': return t('telegram.noToken', { name: 'TELEGRAM_BOT_TOKEN' });
    case 'channel': return t('plugins.needsChannel');
    case 'key': return 'TMDb · ' + t('enrichment.tmdb.notConfigured');
    case 'formats': return t('plugins.needsFormats');
  }
});
const pauseMessage = {
  shoutbox: 'plugins.pauseChat', quests: 'plugins.pauseQuests', watchlist: 'plugins.pauseWatchlist',
  telegram: 'plugins.pauseTelegram', artwork: 'enrichment.scanStatus.pauseHint',
};
const { describe } = usePluginImpact();
const saving = ref(false);
const failed = ref('');

function reload() {
  failed.value = '';
  emit('reload');
}

async function toggle(enabled: boolean) {
  if (saving.value || props.pending || (!props.state.available && (enabled || !canPause.value))) return;
  const { state } = props;
  saving.value = true;
  try {
    if (!enabled) {
      const question = t(pauseMessage[id.value]);
      // Telegram and artwork only run in the background: no page shows them.
      const shown = id.value !== 'telegram' && id.value !== 'artwork';
      if (!window.confirm(shown ? await describe(id.value, question) : question)) return;
    }
    if (id.value === 'telegram') {
      if (enabled) {
        const { config, version } = await $fetch('/api/admin/telegram');
        if (state.version !== version) {
          failed.value = 'plugins.conflict';
          return;
        }
        if (!window.confirm(t('plugins.startTelegram', { channel: config.channel }) + '\n\n' + t('telegram.privacy'))) return;
      }
      await $fetch('/api/admin/telegram', { method: 'PUT', body: { enabled, expectedVersion: state.version } });
    } else if (id.value === 'artwork') {
      if (enabled && !window.confirm(t('enrichment.scanDisclosure'))) return;
      await $fetch('/api/admin/artwork-enrichment/scan', {
        method: 'PUT', body: { paused: !enabled, previous: state.artworkPaused, formats: state.artwork },
      });
    } else {
      if (id.value === 'quests') {
        await $fetch('/api/admin/quests/settings', { method: 'PUT', body: { enabled, expectedMode: state.mode } });
      } else {
        await $fetch(`/api/admin/${id.value}/settings`, { method: 'PUT', body: { enabled, previous: { enabled: state.enabled } } });
      }
      await refreshNuxtData('shared:/api/branding');
    }
    reload();
  } catch (error) {
    failed.value = (error as { statusCode?: number }).statusCode === 409 ? 'plugins.conflict' : 'plugins.failed';
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.format { display:inline-flex; align-items:center; gap:.3rem; padding:.15rem .5rem; border-radius:.5rem; background:rgb(var(--ink)/.06); font-size:.8rem }
</style>
