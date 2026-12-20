<template>
  <div class="card">
    <div class="card-header">
      <div class="flex items-center gap-2">
        <Icon name="ph:shield-warning" class="text-text-muted" />
        <h3 class="text-sm font-medium text-text-primary">{{ t('safeguards.admin.title') }}</h3>
      </div>
    </div>
    <div v-if="fetchError && !form" class="card-body flex flex-wrap items-center justify-between gap-3 text-sm">
      <span class="text-error">{{ t('safeguards.error') }}</span>
      <button type="button" class="btn text-xs" :disabled="pending" @click="() => refresh()">
        {{ t('safeguards.retry') }}
      </button>
    </div>
    <div v-if="form" class="card-body space-y-5">
      <div v-if="message" class="text-xs px-3 py-2 rounded border" :class="message.ok ? 'border-success/30 bg-success/10 text-success' : 'border-error/30 bg-error/10 text-error'">
        {{ message.text }}
      </div>

      <!-- Slur filter -->
      <div class="space-y-2">
        <label class="flex items-center gap-2 text-sm text-text-primary">
          <input v-model="form.slurFilter" type="checkbox" :disabled="saving" @change="save({ slurFilter: form.slurFilter })" />
          {{ t('safeguards.admin.slurFilter') }}
        </label>
        <p class="text-xs text-text-muted">{{ t('safeguards.admin.slurFilterHint') }}</p>
        <label class="block">
          <span class="block text-xs text-text-muted mb-1">{{ t('safeguards.admin.slurWords') }}</span>
          <textarea
            v-model="form.slurWords"
            rows="3"
            spellcheck="false"
            :disabled="saving || !form.slurFilter"
            :placeholder="t('safeguards.admin.slurWordsPlaceholder')"
            class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-xs font-mono text-text-primary disabled:opacity-50"
          />
        </label>
        <button
          type="button"
          class="btn text-xs"
          :disabled="saving || !form.slurFilter"
          @click="save({ slurWords: form.slurWords })"
        >
          {{ t('safeguards.admin.saveWords') }}
        </button>
      </div>

      <!-- Multi-account guard -->
      <div class="space-y-2 pt-4 border-t border-border">
        <label class="flex items-center gap-2 text-sm text-text-primary">
          <input
            v-model="form.multiAccountGuard"
            type="checkbox"
            :disabled="saving"
            @change="save({ multiAccountGuard: form.multiAccountGuard })"
          />
          {{ t('safeguards.admin.multiAccount') }}
        </label>
        <p class="text-xs text-text-muted">{{ t('safeguards.admin.multiAccountHint') }}</p>
        <p v-if="form.lastLoginIpStored === false" class="text-xs text-warning" data-testid="multi-account-no-ip">
          {{ t('safeguards.admin.multiAccountNoIp') }}
        </p>
        <NuxtLink to="/mod/appeals" class="inline-flex items-center gap-1 text-xs text-text-muted hover:text-text-primary underline underline-offset-2">
          {{ t('safeguards.admin.openAppeals') }}
        </NuxtLink>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
interface Safeguards {
  slurFilter: boolean;
  slurWords: string;
  multiAccountGuard: boolean;
  /** false: the server keeps no sign-in address (STORE_LAST_LOGIN_IP=false) */
  lastLoginIpStored?: boolean;
}

const { t } = useI18n();
const { data: form, error: fetchError, pending, refresh } = await useFetch<Safeguards>('/api/admin/safeguards');
const saving = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);

async function save(patch: Partial<Safeguards>) {
  saving.value = true;
  message.value = null;
  // Words typed but not saved yet survive a toggle being saved
  const draftWords = form.value?.slurWords;
  const keepDraft = (saved: Safeguards): Safeguards =>
    'slurWords' in patch || draftWords === undefined ? saved : { ...saved, slurWords: draftWords };
  try {
    form.value = keepDraft(await $fetch<Safeguards>('/api/admin/safeguards', { method: 'PUT', body: patch }));
    message.value = { ok: true, text: t('safeguards.admin.saved') };
  } catch (err) {
    message.value = { ok: false, text: (err as { data?: { message?: string } }).data?.message ?? t('safeguards.error') };
    // Checkboxes already flipped: reload what is saved
    const saved = await $fetch<Safeguards>('/api/admin/safeguards').catch(() => null);
    if (saved) form.value = keepDraft(saved);
  } finally {
    saving.value = false;
  }
}
</script>
