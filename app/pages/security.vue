<template>
  <div>
    <div class="mb-6">
      <h2 class="text-2xl font-semibold tracking-tight text-text-primary">
        {{ t('twofactor.title') }}
      </h2>
      <p class="text-sm text-text-muted mt-0.5">
        {{ t('twofactor.subtitle') }}
      </p>
    </div>

    <!-- Staff requirement: why a moderator or admin landed here -->
    <div
      v-if="status?.setupRequired"
      role="alert"
      class="mb-6 flex items-start gap-3 rounded border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning"
    >
      <Icon name="ph:warning" class="mt-0.5 shrink-0" />
      <p>{{ t('twofactor.card.staffRequired') }}</p>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="flex items-center gap-2">
          <Icon name="ph:shield-check" class="text-text-muted" />
          <h3 class="text-sm font-medium text-text-primary">{{ t('twofactor.card.title') }}</h3>
        </div>
        <span
          v-if="status"
          class="px-2 py-0.5 rounded-sm border text-xs"
          :class="status.enabled ? 'border-seed/40 text-seed' : 'border-border text-text-muted'"
        >
          {{ status.enabled ? t('twofactor.card.on') : t('twofactor.card.off') }}
        </span>
      </div>

      <div v-if="fetchError && !status" class="card-body flex flex-wrap items-center justify-between gap-3 text-sm">
        <span class="text-error">{{ t('twofactor.failed') }}</span>
        <button type="button" class="btn text-xs" :disabled="pending" @click="() => refresh()">
          {{ t('twofactor.retry') }}
        </button>
      </div>

      <!-- Recovery codes: shown once, right after they were generated -->
      <div v-else-if="recoveryCodes" class="card-body space-y-4">
        <div role="alert" class="flex items-start gap-3 rounded border border-warning/40 bg-warning/10 px-4 py-3 text-warning">
          <Icon name="ph:warning" class="mt-0.5 shrink-0" />
          <div class="space-y-1">
            <p class="text-sm font-medium">{{ t('twofactor.recovery.shownOnce') }}</p>
            <p class="text-xs">{{ t('twofactor.recovery.hint') }}</p>
            <p v-if="codesReplaced" class="text-xs">{{ t('twofactor.recovery.replaced') }}</p>
          </div>
        </div>

        <ul class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2" :aria-label="t('twofactor.recovery.title')">
          <li
            v-for="recoveryCode in recoveryCodes"
            :key="recoveryCode"
            class="num text-sm text-center text-text-primary bg-bg-tertiary border border-border rounded px-2 py-1.5 select-all"
          >
            {{ recoveryCode }}
          </li>
        </ul>

        <div class="flex flex-wrap items-center gap-3">
          <button type="button" class="btn btn-secondary" @click="copy('codes', (recoveryCodes ?? []).join('\n'))">
            <Icon :name="copiedKey === 'codes' ? 'ph:check' : 'ph:copy'" />
            {{ copiedKey === 'codes' ? t('twofactor.copied') : t('twofactor.recovery.copyAll') }}
          </button>
          <button type="button" class="btn btn-primary" @click="closeRecoveryCodes">
            {{ t('twofactor.recovery.stored') }}
          </button>
        </div>
      </div>

      <!-- Setup: the secret, then a first code to prove the app holds it -->
      <form v-else-if="setup" class="card-body space-y-5" @submit.prevent="enable">
        <div class="space-y-2">
          <p class="text-sm font-medium text-text-primary">{{ t('twofactor.setup.step1') }}</p>
          <p class="text-xs text-text-muted max-w-2xl">{{ t('twofactor.setup.step1Hint') }}</p>
          <label for="totp-secret" class="block text-xs text-text-muted">{{ t('twofactor.setup.secretLabel') }}</label>
          <div class="flex items-center gap-2 max-w-xl">
            <input
              id="totp-secret"
              :value="groupInFours(setup.secret)"
              readonly
              spellcheck="false"
              class="flex-1 min-w-0 bg-bg-tertiary border border-border rounded px-3 py-2 text-sm font-mono text-text-primary"
              @focus="selectAll"
            />
            <button
              type="button"
              class="p-2 btn-ghost rounded shrink-0"
              :title="copiedKey === 'secret' ? t('twofactor.copied') : t('twofactor.copy')"
              :aria-label="t('twofactor.copy')"
              @click="copy('secret', setup?.secret ?? '')"
            >
              <Icon :name="copiedKey === 'secret' ? 'ph:check' : 'ph:copy'" class="block text-text-muted" />
            </button>
          </div>
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <a :href="setup.uri" class="inline-flex items-center gap-1.5 text-text-primary underline underline-offset-2">
              <Icon name="ph:arrow-square-out" />{{ t('twofactor.setup.openApp') }}
            </a>
            <button type="button" class="inline-flex items-center gap-1.5 text-text-muted hover:text-text-primary" @click="copy('uri', setup?.uri ?? '')">
              <Icon :name="copiedKey === 'uri' ? 'ph:check' : 'ph:copy'" />
              {{ copiedKey === 'uri' ? t('twofactor.copied') : t('twofactor.setup.copyLink') }}
            </button>
          </div>
        </div>

        <div class="space-y-2 pt-4 border-t border-border">
          <label for="totp-first-code" class="block text-sm font-medium text-text-primary">{{ t('twofactor.setup.step2') }}</label>
          <div class="flex flex-wrap items-center gap-2">
            <input
              id="totp-first-code"
              v-model="code"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="7"
              required
              placeholder="123456"
              class="input num w-36 tracking-widest"
            />
            <button type="submit" class="btn btn-primary" :disabled="busy || !codeReady">
              <Icon v-if="busy" name="ph:circle-notch" class="animate-spin" />
              {{ t('twofactor.setup.confirm') }}
            </button>
            <button type="button" class="btn btn-ghost" :disabled="busy" @click="cancelSetup">
              {{ t('twofactor.cancel') }}
            </button>
          </div>
          <p v-if="formError" role="alert" class="text-xs text-error">{{ formError }}</p>
        </div>
      </form>

      <!-- On: recovery codes left, new codes, turn off -->
      <div v-else-if="status?.enabled" class="card-body space-y-4">
        <p class="text-sm text-text-secondary max-w-2xl">{{ t('twofactor.card.onHint') }}</p>
        <p class="text-sm" :class="status.recoveryCodesLeft <= 3 ? 'text-warning' : 'text-text-muted'">
          {{ t('twofactor.recovery.left', { n: status.recoveryCodesLeft }) }}
          <span v-if="status.recoveryCodesLeft <= 3">{{ t('twofactor.recovery.low') }}</span>
        </p>
        <p v-if="status.staffRequired" class="text-xs text-text-muted max-w-2xl">{{ t('twofactor.card.staffKeep') }}</p>

        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="btn text-xs"
            :class="open === 'regenerate' ? 'btn-primary' : 'btn-secondary'"
            :aria-expanded="open === 'regenerate'"
            @click="toggle('regenerate')"
          >
            <Icon name="ph:arrows-clockwise" />{{ t('twofactor.recovery.regenerate') }}
          </button>
          <button
            type="button"
            class="btn text-xs"
            :class="open === 'disable' ? 'btn-primary' : 'btn-secondary !text-danger'"
            :aria-expanded="open === 'disable'"
            @click="toggle('disable')"
          >
            <Icon name="ph:lock-open" />{{ t('twofactor.disable.action') }}
          </button>
        </div>

        <form
          v-if="open"
          class="rounded border border-border bg-bg-tertiary/40 p-3 space-y-3"
          @submit.prevent="open === 'disable' ? disable() : regenerate()"
        >
          <p class="text-xs text-text-muted">
            {{ open === 'disable' ? t('twofactor.disable.hint') : t('twofactor.recovery.regenerateHint') }}
          </p>
          <div class="flex flex-wrap gap-2">
            <input
              v-model="code"
              type="text"
              :inputmode="open === 'disable' ? 'text' : 'numeric'"
              autocomplete="one-time-code"
              :maxlength="open === 'disable' ? 32 : 7"
              required
              class="input num text-xs w-48"
              :placeholder="open === 'disable' ? t('twofactor.disable.codeLabel') : '123456'"
              :aria-label="open === 'disable' ? t('twofactor.disable.codeLabel') : t('twofactor.codeLabel')"
            />
            <button type="submit" class="btn btn-primary text-xs" :disabled="busy || !codeReady">
              <Icon v-if="busy" name="ph:circle-notch" class="animate-spin" />
              {{ open === 'disable' ? t('twofactor.disable.confirm') : t('twofactor.recovery.regenerateConfirm') }}
            </button>
          </div>
          <p v-if="formError" role="alert" class="text-xs text-error">{{ formError }}</p>
        </form>
      </div>

      <!-- Off -->
      <div v-else-if="status" class="card-body space-y-4">
        <p class="text-sm text-text-secondary max-w-2xl">{{ t('twofactor.card.intro') }}</p>
        <p class="text-sm text-text-muted max-w-2xl">{{ t('twofactor.card.noEmail') }}</p>
        <form class="space-y-3 max-w-sm" @submit.prevent="startSetup">
          <label class="block">
            <span class="block text-xs text-text-muted mb-1">{{ t('twofactor.card.passwordLabel') }}</span>
            <input
              v-model="password"
              type="password"
              autocomplete="current-password"
              required
              :disabled="busy"
              class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm text-text-primary disabled:opacity-50"
            />
          </label>
          <p class="text-xs text-text-muted">{{ t('twofactor.card.passwordHint') }}</p>
          <button type="submit" class="btn btn-primary" :disabled="busy || !password">
            <Icon :name="busy ? 'ph:circle-notch' : 'ph:shield-check'" :class="{ 'animate-spin': busy }" />
            {{ t('twofactor.card.start') }}
          </button>
        </form>
        <p v-if="formError" role="alert" class="text-xs text-error">{{ formError }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useNotificationStore } from '~/stores/notifications';
import { groupInFours } from '~~/shared/utils/twoFactor';
import { deriveLoginVerifier } from '~/utils/crypto';

interface TwoFactorStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
  staffRequired: boolean;
  setupRequired: boolean;
}

const { t } = useI18n();
const notifications = useNotificationStore();
const { user, fetch: fetchSession } = useUserSession();

const { data: status, error: fetchError, pending, refresh } = await useFetch<TwoFactorStatus>('/api/auth/2fa/status');

// Kept in memory only: leaving the page drops the secret and the codes
const setup = ref<{ secret: string; uri: string } | null>(null);
const recoveryCodes = ref<string[] | null>(null);
// The codes on screen replace an earlier list (new codes, not a first setup)
const codesReplaced = ref(false);

const open = ref<'regenerate' | 'disable' | null>(null);
const code = ref('');
const busy = ref(false);
const formError = ref('');

// Six digits, or a recovery code where one is accepted (longer)
const codeReady = computed(() => code.value.replace(/\s+/g, '').length >= 6);

function toggle(key: 'regenerate' | 'disable') {
  open.value = open.value === key ? null : key;
  code.value = '';
  formError.value = '';
}

/** Wrong codes are said in the member's language, the rest as the server put it */
function errorText(error: unknown): string {
  const failure = error as { statusCode?: number; data?: { message?: string } };
  if (failure.statusCode === 400) return t('twofactor.wrongCode');
  return failure.data?.message || t('twofactor.failed');
}

async function act(request: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  formError.value = '';
  try {
    await request();
  } catch (error) {
    formError.value = errorText(error);
  } finally {
    busy.value = false;
  }
}

// The password is proven like at sign-in (it never leaves the browser): an
// open session alone must not be enough to enrol an authenticator
const password = ref('');
const startSetup = () =>
  act(async () => {
    const username = user.value?.username ?? '';
    const challenge = await $fetch<{ salt: string; challenge: string }>('/api/auth/challenge', {
      query: { username },
    });
    const verifier = await deriveLoginVerifier(password.value, challenge.salt);
    try {
      setup.value = await $fetch<{ secret: string; uri: string }>('/api/auth/2fa/setup', {
        method: 'POST',
        body: { challenge: challenge.challenge, verifier },
      });
    } catch (error) {
      const data = (error as { data?: { data?: { password?: string } } }).data?.data;
      // Shaped like a server error, so act() shows it as is
      if (data?.password === 'invalid') throw { data: { message: t('twofactor.card.wrongPassword') } };
      throw error;
    }
    password.value = '';
    code.value = '';
  });

function cancelSetup() {
  // The pending secret stays stored but unused: the next setup replaces it
  setup.value = null;
  code.value = '';
  formError.value = '';
}

function showRecoveryCodes(codes: string[], replaced: boolean) {
  recoveryCodes.value = codes;
  codesReplaced.value = replaced;
  setup.value = null;
  open.value = null;
  code.value = '';
}

const enable = () =>
  act(async () => {
    const res = await $fetch<{ recoveryCodes: string[] }>('/api/auth/2fa/enable', {
      method: 'POST',
      body: { code: code.value },
    });
    showRecoveryCodes(res.recoveryCodes, false);
    notifications.success(t('twofactor.enabled'));
    // The session no longer sends a staff member here; the card shows "On"
    await Promise.all([refresh(), fetchSession()]);
  });

const regenerate = () =>
  act(async () => {
    const res = await $fetch<{ recoveryCodes: string[] }>('/api/auth/2fa/recovery-codes', {
      method: 'POST',
      body: { code: code.value },
    });
    showRecoveryCodes(res.recoveryCodes, true);
    await refresh();
  });

const disable = () =>
  act(async () => {
    await $fetch('/api/auth/2fa/disable', { method: 'POST', body: { code: code.value } });
    open.value = null;
    code.value = '';
    notifications.success(t('twofactor.disable.done'));
    await Promise.all([refresh(), fetchSession()]);
  });

function closeRecoveryCodes() {
  recoveryCodes.value = null;
  codesReplaced.value = false;
}

function selectAll(event: FocusEvent) {
  (event.target as HTMLInputElement).select();
}

const copiedKey = ref<string | null>(null);
async function copy(key: string, value: string) {
  try {
    await navigator.clipboard.writeText(value);
    copiedKey.value = key;
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null;
    }, 2000);
  } catch {
    notifications.error(t('twofactor.copyFailed'));
  }
}

useHead({ title: () => t('twofactor.title') });
</script>
