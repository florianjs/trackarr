<template>
  <div class="min-h-screen bg-bg-primary flex items-center justify-center px-4 py-12">
    <div class="w-full max-w-md bg-bg-secondary border border-error/30 rounded-lg p-6">
      <div class="flex items-center gap-3 mb-4">
        <Icon name="ph:warning-octagon" class="text-error text-3xl shrink-0" />
        <h1 class="text-lg font-bold text-text-primary">{{ t('emergency.title') }}</h1>
      </div>

      <!-- Encrypted: by this page, or before it was opened -->
      <div v-if="outcome" class="space-y-2">
        <p class="flex items-center gap-2 text-sm font-medium text-success">
          <Icon name="ph:lock-simple" class="shrink-0" />
          {{ outcome === 'done' ? t('emergency.done') : t('emergency.already') }}
        </p>
        <p class="text-sm text-text-muted">{{ t('emergency.doneHint') }}</p>
      </div>

      <div v-else-if="restored" class="space-y-3">
        <p class="flex items-center gap-2 text-sm font-medium text-success">
          <Icon name="ph:lock-open" class="shrink-0" />
          {{ t('emergency.restored') }}
        </p>
        <p v-if="redisPurgePending" role="status" class="text-sm text-warning">
          {{ t('admin.panic.redisPurgeHandoff') }}
        </p>
        <NuxtLink to="/auth/login" class="text-sm underline text-text-primary">{{ t('emergency.signIn') }}</NuxtLink>
      </div>

      <div v-else-if="!showRestore">
        <p class="text-sm text-text-muted mb-4">{{ t('emergency.text') }}</p>
        <p v-if="ready && !token" class="text-sm text-warning mb-4">{{ t('emergency.noToken') }}</p>
        <p v-if="error" class="text-sm text-error mb-4">{{ error }}</p>
        <!-- A button, not the page load: opening the link (or a preview of it) fires nothing -->
        <button
          type="button"
          class="w-full bg-error text-paper text-sm font-bold py-3 rounded hover:bg-error/90 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2"
          :disabled="!token || loading"
          @click="trigger()"
        >
          <Icon :name="loading ? 'ph:circle-notch' : 'ph:lock-simple'" :class="{ 'animate-spin': loading }" />
          {{ loading ? t('emergency.working') : t('emergency.confirm') }}
        </button>
      </div>

      <!-- Restore: nobody can sign in while encrypted, so it is offered here -->
      <div v-if="!restored" class="mt-6 pt-4 border-t border-border">
        <button
          v-if="!showRestore"
          type="button"
          class="text-xs text-text-muted hover:text-text-primary underline"
          @click="showRestore = true"
        >
          {{ t('emergency.restoreToggle') }}
        </button>
        <form v-else class="space-y-3" @submit.prevent="restore()">
          <p class="text-sm text-text-muted">{{ t('emergency.restoreText') }}</p>
          <div>
            <label for="emergencyPanicPassword" class="block text-xs font-medium text-text-muted mb-2">
              {{ t('admin.panic.password') }}
            </label>
            <input
              id="emergencyPanicPassword"
              v-model="panicPassword"
              type="password"
              autocomplete="off"
              class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-success transition-colors"
            />
          </div>
          <p v-if="restoreError" class="text-sm text-error">{{ restoreError }}</p>
          <button
            type="submit"
            class="w-full bg-success text-paper text-sm font-bold py-2.5 rounded hover:bg-success/90 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
            :disabled="!panicPassword || loading"
          >
            <Icon v-if="loading" name="ph:circle-notch" class="animate-spin" />
            {{ loading ? t('emergency.restoring') : t('emergency.restore') }}
          </button>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { TRIGGER_ENDPOINT, tokenFromHash } from '~~/shared/utils/remotePanic';

definePageMeta({
  layout: false,
});

const { t } = useI18n();

useHead({
  title: () => t('emergency.pageTitle'),
  // The token is in the fragment: keep it away from search engines and referrers
  meta: [
    { name: 'robots', content: 'noindex, nofollow' },
    { name: 'referrer', content: 'no-referrer' },
  ],
});

const token = ref<string | null>(null);
// The fragment is only known in the browser
const ready = ref(false);
const loading = ref(false);
const error = ref('');
const outcome = ref<'done' | 'already' | null>(null);

const showRestore = ref(false);
const panicPassword = ref('');
const restoreError = ref('');
const restored = ref(false);
const redisPurgePending = ref(false);

onMounted(() => {
  token.value = tokenFromHash(window.location.hash);
  ready.value = true;
});

async function trigger() {
  if (!token.value || loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    const result = await $fetch<{ alreadyEncrypted: boolean }>(TRIGGER_ENDPOINT, {
      method: 'POST',
      body: { token: token.value },
    });
    outcome.value = result.alreadyEncrypted ? 'already' : 'done';
    // Spent: drop it from the address bar and the history entry
    window.history.replaceState(null, '', window.location.pathname);
    token.value = null;
  } catch (err) {
    const status = apiErrorStatus(err);
    if (status === 401) error.value = t('emergency.invalid');
    else if (status === 429 || status === 403) error.value = t('emergency.tooMany');
    else error.value = t('emergency.failed');
  } finally {
    loading.value = false;
  }
}

async function restore() {
  if (!panicPassword.value || loading.value) return;
  loading.value = true;
  restoreError.value = '';
  try {
    const result = await $fetch<{ redisPurged: boolean }>('/api/admin/panic/restore', {
      method: 'POST',
      body: { panicPassword: panicPassword.value },
    });
    redisPurgePending.value = result.redisPurged === false;
    restored.value = true;
    outcome.value = null;
    panicPassword.value = '';
  } catch (err) {
    restoreError.value = apiErrorMessage(err) || t('emergency.restoreFailed');
  } finally {
    loading.value = false;
  }
}
</script>
