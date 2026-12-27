<template>
  <form class="card" @submit.prevent="save">
    <div class="card-header flex items-center justify-between gap-3">
      <h3 class="flex items-center gap-2 text-sm font-medium text-text-primary">
        <Icon name="ph:telegram-logo" class="text-text-muted" />{{ t('telegram.title') }}
      </h3>
      <span v-if="data" class="text-xs text-text-muted" role="status">
        {{ t(data.config.enabled && !data.reason ? 'telegram.on' : 'telegram.off') }}
      </span>
    </div>
    <div v-if="data" class="card-body space-y-4">
      <p class="text-sm text-text-secondary">{{ t('telegram.hint') }}</p>
      <p v-if="unavailable" class="text-sm text-warning" role="status">{{ unavailable }}</p>
      <label class="block space-y-1">
        <span class="block text-sm font-medium">{{ t('telegram.channel') }}</span>
        <input v-model.trim="form.channel" class="input w-full max-w-sm" dir="ltr" placeholder="@my_channel" autocomplete="off" spellcheck="false" />
        <span class="block text-xs text-text-muted">{{ t('telegram.channelHint') }}</span>
      </label>
      <label class="flex items-center gap-2 text-sm"><input v-model="form.description" type="checkbox" />{{ t('telegram.description') }}</label>
      <div class="flex items-center gap-2 text-sm">
        <ToggleSwitch v-model="form.enabled" :aria-label="t('telegram.enable')" :disabled="busy || (!form.enabled && (!data.hasToken || !form.channel || data.reason === 'demo'))" />
        <span>{{ t('telegram.enable') }}</span>
      </div>
      <p class="text-xs text-text-muted">{{ t('telegram.privacy') }}</p>
      <p v-if="data.config.enabled && data.error" class="text-sm text-danger" role="alert">{{ t('telegram.lastError', { error: data.error }) }}</p>
      <p v-else-if="data.sentAt" class="text-xs text-text-muted">{{ t('telegram.lastSent', { date: formatDate(data.sentAt) }) }}</p>
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="btn btn-primary" :disabled="busy || !valid || !dirty || stale">{{ t('common.save') }}</button>
        <button type="button" class="btn btn-secondary" :disabled="busy || !valid || !form.channel || !data.hasToken || data.reason === 'demo'" @click="test">
          <Icon name="ph:paper-plane-tilt" />{{ t('telegram.test') }}
        </button>
      </div>
      <p v-if="form.channel && !valid" class="text-sm text-danger" role="alert">{{ t('telegram.badChannel') }}</p>
      <p v-if="stale" class="text-sm text-warning" role="status">
        {{ t('plugins.conflict') }} <button type="button" class="underline" @click="reload">{{ t('common.refresh') }}</button>
      </p>
    </div>
    <p v-else class="card-body text-sm" role="status">{{ t(loadError ? 'telegram.failed' : 'common.loading') }}</p>
  </form>
</template>

<script setup lang="ts">
import { useEventListener } from '@vueuse/core';
import { useNotificationStore } from '~/stores/notifications';
import { formatDate } from '~/utils/format';
import { DEFAULT_TELEGRAM, telegramSchema } from '~~/shared/utils/telegram';

const { t } = useI18n();
const notifications = useNotificationStore();
const { data, error: loadError, refresh } = await useFetch('/api/admin/telegram');
const form = ref({ ...(data.value?.config ?? DEFAULT_TELEGRAM) });
const baseline = shallowRef(data.value);
const dirty = computed(() => {
  const saved = baseline.value?.config ?? DEFAULT_TELEGRAM;
  return form.value.channel !== saved.channel || form.value.enabled !== saved.enabled || form.value.description !== saved.description;
});
const stale = computed(() => dirty.value && data.value && data.value.version !== baseline.value?.version);
const unavailable = computed(() => {
  switch (data.value?.reason) {
    case 'demo': return t('plugins.demo');
    case 'token': return t('telegram.noToken', { name: 'TELEGRAM_BOT_TOKEN' });
    case 'channel': return t('plugins.needsChannel');
  }
});
const valid = computed(() => telegramSchema.safeParse(form.value).success);
const busy = ref(false);

function sync() {
  if (!data.value) return;
  baseline.value = data.value;
  form.value = { ...data.value.config };
}
watch(data, () => { if (!dirty.value && !busy.value) sync(); });
useEventListener('focus', () => { if (!busy.value) void refresh(); });

async function reload() {
  await refresh();
  sync();
}

async function save() {
  if (!data.value || busy.value || !valid.value || !dirty.value || stale.value) return;
  const channelChanges = form.value.channel !== data.value.config.channel;
  if (form.value.enabled && (!data.value.config.enabled || channelChanges) && !window.confirm(
    t('plugins.startTelegram', { channel: form.value.channel }) + '\n\n' + t('telegram.privacy'),
  )) return;
  busy.value = true;
  try {
    await $fetch('/api/admin/telegram', { method: 'PUT', body: { ...form.value, expectedVersion: baseline.value?.version ?? '' } });
    await reload();
    notifications.success(t('telegram.saved'));
  } catch (error) {
    const conflict = (error as { statusCode?: number }).statusCode === 409;
    if (conflict) await refresh();
    notifications.error(t(conflict ? 'plugins.conflict' : 'telegram.failed'));
  } finally {
    busy.value = false;
  }
}
async function test() {
  busy.value = true;
  try {
    const { ok, error } = await $fetch('/api/admin/telegram/test', { method: 'POST', body: { ...form.value, enabled: false } });
    if (ok) notifications.success(t('telegram.testSent'));
    else notifications.error(t('telegram.testFailed'), error ?? undefined);
  } catch {
    notifications.error(t('telegram.testFailed'));
  } finally {
    busy.value = false;
  }
}
</script>
