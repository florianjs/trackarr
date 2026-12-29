<template>
  <div class="card mt-6">
    <div class="card-header">
      <h3 class="flex items-center gap-2 text-sm font-medium text-text-primary">
        <Icon name="ph:ticket-bold" class="text-text-muted" aria-hidden="true" />{{ t('tokens.name') }}
      </h3>
    </div>
    <div class="card-body space-y-6">
      <p class="text-xs text-text-muted">{{ t('tokens.admin.description') }}</p>

      <form class="space-y-1" @submit.prevent="saveHours">
        <div class="flex flex-wrap items-end gap-3">
          <label class="space-y-1">
            <span class="block text-xs font-bold text-text-muted">{{ t('tokens.admin.hours') }}</span>
            <input v-model.number="hours" name="hours" type="number" min="1" :max="MAX_TOKEN_HOURS" step="1" required class="input w-40 !py-2 text-xs font-mono" />
          </label>
          <button class="btn btn-primary !py-2 text-xs" :disabled="busy">{{ t('common.save') }}</button>
        </div>
        <p class="text-xs text-text-muted">{{ t('tokens.admin.hoursHint') }}</p>
      </form>

      <form class="space-y-3" @submit.prevent="grant">
        <h4 class="text-sm font-medium">{{ t('tokens.admin.grant') }}</h4>
        <div class="flex flex-wrap gap-4 text-sm">
          <label v-for="to in (['member', 'all'] as const)" :key="to" class="flex items-center gap-2">
            <input v-model="form.to" type="radio" name="to" :value="to" />{{ t(`tokens.admin.${to}`) }}
          </label>
        </div>
        <div class="flex flex-wrap items-end gap-3">
          <label v-if="form.to === 'member'" class="space-y-1">
            <span class="block text-xs font-bold text-text-muted">{{ t('bonus.admin.grantUser') }}</span>
            <input v-model.trim="form.user" name="user" type="text" autocomplete="off" required maxlength="100" class="input !py-2 text-xs font-mono" />
          </label>
          <label class="space-y-1">
            <span class="block text-xs font-bold text-text-muted">{{ t(form.to === 'all' ? 'tokens.admin.amount' : 'bonus.admin.grantAmount') }}</span>
            <input v-model.number="form.amount" name="amount" type="number" :min="form.to === 'all' ? 1 : -1000" max="1000" step="1" required class="input w-40 !py-2 text-xs font-mono" />
          </label>
          <label class="space-y-1 flex-1 min-w-48">
            <span class="block text-xs font-bold text-text-muted">{{ t('bonus.admin.grantReason') }}</span>
            <input v-model.trim="form.reason" name="reason" type="text" required maxlength="200" class="input w-full !py-2 text-xs" />
          </label>
          <button class="btn btn-primary !py-2 text-xs" :disabled="busy || !form.amount">{{ t('bonus.admin.grantSubmit') }}</button>
        </div>
      </form>

      <p v-if="message" class="text-xs" :class="message.ok ? 'text-success' : 'text-error'" role="status">{{ message.text }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { DEFAULT_TOKEN_HOURS, MAX_TOKEN_HOURS } from '~~/shared/utils/freeleechTokens';

const { t } = useI18n();
const { data } = await useFetch<{ hours: number }>('/api/admin/freeleech/tokens');
const hours = ref(data.value?.hours ?? DEFAULT_TOKEN_HOURS);
const form = reactive({ to: 'member' as 'member' | 'all', user: '', amount: 1, reason: '' });
const busy = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);

async function run(action: () => Promise<string>) {
  busy.value = true;
  message.value = null;
  try {
    message.value = { ok: true, text: await action() };
  } catch (err) {
    message.value = { ok: false, text: (err as { data?: { message?: string } }).data?.message ?? t('common.error') };
  } finally {
    busy.value = false;
  }
}

function saveHours() {
  return run(async () => {
    await $fetch('/api/admin/freeleech/tokens', { method: 'PUT', body: { hours: hours.value } });
    return t('common.saved');
  });
}

async function grant() {
  const { to, user, amount, reason } = form;
  if (to === 'all' && !await requestConfirmation(t('tokens.admin.confirmAll', { n: amount }))) return;
  await run(async () => {
    const result = await $fetch<{ members: number; balance: number | null; username: string | null }>('/api/admin/freeleech/tokens', {
      method: 'POST',
      body: to === 'all' ? { to, amount, reason } : { to, user, amount, reason },
    });
    form.reason = '';
    return to === 'all'
      ? t('tokens.admin.doneAll', { n: result.members })
      : t('tokens.admin.done', { username: result.username ?? user, n: result.balance ?? 0 });
  });
}
</script>
