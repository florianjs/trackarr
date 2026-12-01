<template>
  <div class="card">
    <div class="card-header">
      <div class="flex items-center gap-2">
        <Icon name="ph:lock-simple" class="text-text-muted" />
        <h3 class="text-sm font-medium text-text-primary">{{ t('twofactor.admin.title') }}</h3>
      </div>
      <span v-if="policy" class="text-xs text-text-muted">
        {{ t('twofactor.admin.staffCount', { enabled: policy.staffEnabled, total: policy.staffTotal }) }}
      </span>
    </div>
    <div v-if="fetchError && !policy" class="card-body flex flex-wrap items-center justify-between gap-3 text-sm">
      <span class="text-error">{{ t('twofactor.failed') }}</span>
      <button type="button" class="btn text-xs" :disabled="pending" @click="() => refresh()">
        {{ t('twofactor.retry') }}
      </button>
    </div>
    <div v-if="policy" class="card-body space-y-3">
      <p class="text-xs text-text-muted">{{ t('twofactor.admin.intro') }}</p>
      <div v-if="message" class="text-xs px-3 py-2 rounded border" :class="message.ok ? 'border-success/30 bg-success/10 text-success' : 'border-error/30 bg-error/10 text-error'">
        {{ message.text }}
      </div>

      <div class="space-y-2">
        <label class="flex items-center gap-2 text-sm text-text-primary">
          <!-- Turning it off is always possible; turning it on needs the admin's own two-factor -->
          <input v-model="policy.required" type="checkbox" :disabled="saving || (!policy.required && !policy.ownEnabled)" @change="save()" />
          {{ t('twofactor.admin.require') }}
        </label>
        <p class="text-xs text-text-muted">{{ t('twofactor.admin.requireHint') }}</p>
      </div>

      <p v-if="!policy.ownEnabled" class="flex flex-wrap items-center gap-x-1.5 text-xs text-warning">
        <Icon name="ph:warning" class="shrink-0" />
        {{ t('twofactor.admin.ownFirst') }}
        <NuxtLink :to="TWO_FACTOR_PAGE" class="underline">{{ t('twofactor.nav') }}</NuxtLink>
      </p>
      <p v-else-if="missing > 0" class="text-xs" :class="policy.required ? 'text-text-muted' : 'text-warning'">
        {{ t(policy.required ? 'twofactor.admin.missingClosed' : 'twofactor.admin.missingWarn', { n: missing }) }}
      </p>

      <p class="text-xs text-text-muted pt-3 border-t border-border">{{ t('twofactor.admin.lost') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { TWO_FACTOR_PAGE } from '~~/shared/utils/twoFactor';

interface StaffTwoFactorPolicy {
  required: boolean;
  ownEnabled: boolean;
  staffTotal: number;
  staffEnabled: number;
}

const { t } = useI18n();
const { data: policy, error: fetchError, pending, refresh } = await useFetch<StaffTwoFactorPolicy>(
  '/api/admin/security/two-factor'
);
const saving = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);

// Staff members who would be (or are) sent to set two-factor up
const missing = computed(() => (policy.value ? policy.value.staffTotal - policy.value.staffEnabled : 0));

async function save() {
  if (!policy.value) return;
  saving.value = true;
  message.value = null;
  try {
    policy.value = await $fetch<StaffTwoFactorPolicy>('/api/admin/security/two-factor', {
      method: 'PUT',
      body: { required: policy.value.required },
    });
    message.value = { ok: true, text: t('twofactor.admin.saved') };
  } catch (err) {
    message.value = { ok: false, text: (err as { data?: { message?: string } }).data?.message ?? t('twofactor.failed') };
    // The checkbox already flipped: show what is saved
    const saved = await $fetch<StaffTwoFactorPolicy>('/api/admin/security/two-factor').catch(() => null);
    if (saved) policy.value = saved;
  } finally {
    saving.value = false;
  }
}
</script>
