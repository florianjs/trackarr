<template>
  <form class="card" @submit.prevent="save">
    <div class="card-header flex items-center justify-between gap-3">
      <h3 class="flex items-center gap-2 text-sm font-medium text-text-primary">
        <Icon name="ph:telegram-logo" class="text-text-muted" />{{ t('telegram.title') }}
      </h3>
      <span v-if="data" class="text-xs text-text-muted" role="status">{{ t(data.config.enabled ? 'telegram.on' : 'telegram.off') }}</span>
    </div>
    <div v-if="data" class="card-body space-y-4">
      <p class="text-sm text-text-secondary">{{ t('telegram.hint') }}</p>
      <p v-if="!data.hasToken" class="text-sm text-warning" role="status">{{ t('telegram.noToken', { name: 'TELEGRAM_BOT_TOKEN' }) }}</p>
      <label class="block space-y-1">
        <span class="block text-sm font-medium">{{ t('telegram.channel') }}</span>
        <input v-model.trim="form.channel" class="input w-full max-w-sm" dir="ltr" placeholder="@my_channel" autocomplete="off" spellcheck="false" />
        <span class="block text-xs text-text-muted">{{ t('telegram.channelHint') }}</span>
      </label>
      <label class="flex items-center gap-2 text-sm"><input v-model="form.description" type="checkbox" />{{ t('telegram.description') }}</label>
      <label class="flex items-center gap-2 text-sm"><input v-model="form.enabled" type="checkbox" :disabled="!data.hasToken && !form.enabled" />{{ t('telegram.enable') }}</label>
      <p class="text-xs text-text-muted">{{ t('telegram.privacy') }}</p>
      <p v-if="data.config.enabled && data.error" class="text-sm text-danger" role="alert">{{ t('telegram.lastError', { error: data.error }) }}</p>
      <p v-else-if="data.sentAt" class="text-xs text-text-muted">{{ t('telegram.lastSent', { date: formatDate(data.sentAt) }) }}</p>
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="btn btn-primary" :disabled="busy || !valid">{{ t('common.save') }}</button>
        <button type="button" class="btn btn-secondary" :disabled="busy || !valid || !form.channel || !data.hasToken" @click="test">
          <Icon name="ph:paper-plane-tilt" />{{ t('telegram.test') }}
        </button>
      </div>
      <p v-if="form.channel && !valid" class="text-sm text-danger" role="alert">{{ t('telegram.badChannel') }}</p>
    </div>
    <p v-else class="card-body text-sm" role="status">{{ t(loadError ? 'telegram.failed' : 'common.loading') }}</p>
  </form>
</template>

<script setup lang="ts">
import { useNotificationStore } from '~/stores/notifications';
import { formatDate } from '~/utils/format';
import { DEFAULT_TELEGRAM, telegramSchema } from '~~/shared/utils/telegram';

const { t } = useI18n();
const notifications = useNotificationStore();
const { data, error: loadError, refresh } = await useFetch('/api/admin/telegram');
const form = ref({ ...(data.value?.config ?? DEFAULT_TELEGRAM) });
const valid = computed(() => telegramSchema.safeParse(form.value).success);
const busy = ref(false);

async function save() {
  busy.value = true;
  try {
    await $fetch('/api/admin/telegram', { method: 'PUT', body: { ...form.value, expectedVersion: data.value?.version } });
    await refresh();
    if (data.value) form.value = { ...data.value.config };
    notifications.success(t('telegram.saved'));
  } catch (error) {
    notifications.error(t((error as { statusCode?: number }).statusCode === 409 ? 'plugins.conflict' : 'telegram.failed'));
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
