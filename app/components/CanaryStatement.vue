<template>
  <div>
    <div class="mb-6 flex items-center gap-3">
      <!-- The yellow canary: alive only while the statement stands -->
      <Icon
        :name="status === 'valid' ? 'ph:bird-fill' : 'ph:bird'"
        class="text-3xl shrink-0"
        :class="status === 'valid' ? 'text-yellow-400' : 'text-text-muted'"
      />
      <div>
        <h2 class="text-2xl font-semibold tracking-tight text-text-primary">{{ t('canary.title') }}</h2>
        <p class="text-sm mt-0.5" :class="statusClass">{{ statusText }}</p>
      </div>
    </div>

    <div class="card">
      <div class="card-body space-y-4">
        <p class="text-sm text-text-muted">{{ t('canary.what') }}</p>

        <template v-if="canary?.statement">
          <pre
            class="bg-bg-tertiary border border-border rounded px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap break-words overflow-x-auto"
            :class="{ 'opacity-60': status === 'expired' }"
            dir="auto"
          >{{ canary.statement }}</pre>
          <p v-if="canary.publishedAt" class="text-xs text-text-muted">
            {{ t('canary.published', { date: formatDate(canary.publishedAt) }) }}
          </p>
          <p class="text-xs text-text-muted">{{ t('canary.verify') }}</p>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { isCanaryAlive, type CanaryStatus } from '~~/shared/utils/canary';

interface PublicCanary {
  status: CanaryStatus;
  statement: string | null;
  publishedAt: string | null;
  expiresAt: string | null;
  validDays: number | null;
}

const { t } = useI18n();

const { data: canary, refresh } = await useFetch<PublicCanary>('/api/canary');

// Judged against the reader's clock too, which ticks: a page left open must
// not keep showing "valid" past the expiry, nor a statement that was withdrawn
const now = useCanaryClock(() => refresh());
const status = computed<CanaryStatus>(() => {
  if (!canary.value || canary.value.status === 'none') return 'none';
  // The server's "expired" stands whatever this clock says
  if (canary.value.status === 'expired') return 'expired';
  return isCanaryAlive(canary.value.expiresAt, now.value ?? new Date()) ? 'valid' : 'expired';
});

const statusText = computed(() => {
  const date = canary.value?.expiresAt ? formatDate(canary.value.expiresAt) : '';
  if (status.value === 'valid') return t('canary.validText', { date });
  if (status.value === 'expired') return t('canary.expiredText', { date });
  return t('canary.noneText');
});

const statusClass = computed(() => {
  if (status.value === 'valid') return 'text-success';
  if (status.value === 'expired') return 'text-error';
  return 'text-warning';
});
</script>
