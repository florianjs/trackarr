<template>
  <div class="card">
    <div class="card-header">
      <div class="flex items-center gap-2">
        <Icon name="ph:bird-fill" :class="status === 'valid' ? 'text-yellow-400' : 'text-text-muted'" />
        <h3 class="text-sm font-medium text-text-primary">{{ t('canary.admin.title') }}</h3>
      </div>
      <span class="text-xs" :class="statusClass">{{ statusText }}</span>
    </div>

    <div v-if="fetchError && !canary" class="card-body flex flex-wrap items-center justify-between gap-3 text-sm">
      <span class="text-error">{{ t('canary.admin.failed') }}</span>
      <button type="button" class="btn text-xs" :disabled="pending" @click="retry">
        {{ t('canary.admin.retry') }}
      </button>
    </div>

    <div v-else class="card-body space-y-3">
      <p class="text-xs text-text-muted">{{ t('canary.admin.intro') }}</p>
      <p class="text-xs text-text-muted">{{ t('canary.admin.panicNote') }}</p>
      <p class="text-xs text-text-muted">{{ t('federation.canaryNote') }}</p>

      <div
        v-if="message"
        class="text-xs px-3 py-2 rounded border"
        :class="message.ok ? 'border-success/30 bg-success/10 text-success' : 'border-error/30 bg-error/10 text-error'"
      >
        {{ message.text }}
      </div>

      <div>
        <div class="flex items-center justify-between mb-1">
          <label for="canaryStatement" class="text-xs font-medium text-text-muted">
            {{ t('canary.admin.statement') }}
          </label>
          <button
            v-if="!statement.trim()"
            type="button"
            class="text-xs text-text-muted hover:text-text-primary underline"
            @click="statement = t('canary.admin.templateText')"
          >
            {{ t('canary.admin.template') }}
          </button>
        </div>
        <textarea
          id="canaryStatement"
          v-model="statement"
          rows="9"
          :maxlength="CANARY_MAX_STATEMENT"
          spellcheck="false"
          dir="auto"
          class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-xs font-mono focus:outline-none focus:border-white transition-colors"
        ></textarea>
        <p class="text-xs text-text-muted mt-1">{{ t('canary.admin.statementHint') }}</p>
      </div>

      <div>
        <label for="canaryValidDays" class="block text-xs font-medium text-text-muted mb-1">
          {{ t('canary.admin.validDays') }}
        </label>
        <input
          id="canaryValidDays"
          v-model.number="validDays"
          type="number"
          :min="CANARY_MIN_DAYS"
          :max="CANARY_MAX_DAYS"
          class="w-28 bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white transition-colors"
        />
        <p class="text-xs text-text-muted mt-1">{{ t('canary.admin.validDaysHint') }}</p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="btn text-xs" :disabled="saving || !canPublish" @click="publish()">
          {{ canary?.statement ? t('canary.admin.renew') : t('canary.admin.publish') }}
        </button>
        <button
          v-if="canary?.statement"
          type="button"
          class="btn text-xs text-error"
          :disabled="saving"
          @click="remove()"
        >
          {{ t('canary.admin.remove') }}
        </button>
        <NuxtLink to="/canary" class="text-xs text-text-muted hover:text-text-primary underline ms-auto">
          {{ t('canary.admin.view') }}
        </NuxtLink>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  CANARY_DEFAULT_DAYS,
  CANARY_MAX_DAYS,
  CANARY_MAX_STATEMENT,
  CANARY_MIN_DAYS,
  isCanaryAlive,
  parseValidDays,
  type CanaryStatus,
} from '~~/shared/utils/canary';

interface PublicCanary {
  status: CanaryStatus;
  statement: string | null;
  publishedAt: string | null;
  expiresAt: string | null;
  validDays: number | null;
}

const { t } = useI18n();

const { data: canary, error: fetchError, pending, refresh } = await useFetch<PublicCanary>('/api/canary', {
  key: 'admin-canary',
});

const statement = ref(canary.value?.statement ?? '');
const validDays = ref<number>(canary.value?.validDays ?? CANARY_DEFAULT_DAYS);

// The first load failed and the editor opened empty: once Retry succeeds, fill
// it with the published statement, or renewing it would be impossible. Never
// afterwards: what the admin is typing is not overwritten.
let loaded = !fetchError.value;
async function retry() {
  await refresh();
  if (loaded || fetchError.value) return;
  loaded = true;
  statement.value = canary.value?.statement ?? '';
  validDays.value = canary.value?.validDays ?? CANARY_DEFAULT_DAYS;
}
const saving = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);

const canPublish = computed(
  () => statement.value.trim().length > 0 && parseValidDays(validDays.value) !== null
);

// The clock ticks: a page left open shows "expired" at the expiry
const now = useCanaryClock();
const status = computed<CanaryStatus>(() => {
  if (!canary.value?.statement) return 'none';
  return isCanaryAlive(canary.value.expiresAt, now.value ?? new Date()) ? 'valid' : 'expired';
});

const statusText = computed(() => {
  const date = canary.value?.expiresAt ? formatDate(canary.value.expiresAt) : '';
  if (status.value === 'valid') return t('canary.admin.statusValid', { date });
  if (status.value === 'expired') return t('canary.admin.statusExpired', { date });
  return t('canary.admin.statusNone');
});

const statusClass = computed(() => {
  if (status.value === 'valid') return 'text-success';
  if (status.value === 'expired') return 'text-error';
  return 'text-text-muted';
});

async function publish() {
  if (!canPublish.value || saving.value) return;
  saving.value = true;
  message.value = null;
  try {
    canary.value = await $fetch<PublicCanary>('/api/admin/canary', {
      method: 'PUT',
      body: { statement: statement.value, validDays: validDays.value },
    });
    message.value = { ok: true, text: t('canary.admin.saved') };
    // The footer reads the branding: bring the bird back at once
    await refreshNuxtData('shared:/api/branding');
  } catch (err) {
    message.value = { ok: false, text: apiErrorMessage(err) || t('canary.admin.failed') };
  } finally {
    saving.value = false;
  }
}

async function remove() {
  if (!await requestConfirmation(t('canary.admin.removeConfirm'))) return;
  saving.value = true;
  message.value = null;
  try {
    canary.value = await $fetch<PublicCanary>('/api/admin/canary', { method: 'DELETE' });
    message.value = { ok: true, text: t('canary.admin.removed') };
    await refreshNuxtData('shared:/api/branding');
  } catch (err) {
    message.value = { ok: false, text: apiErrorMessage(err) || t('canary.admin.failed') };
  } finally {
    saving.value = false;
  }
}
</script>
