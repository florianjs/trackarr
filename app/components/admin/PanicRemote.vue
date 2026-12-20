<template>
  <div class="card border-error/30">
    <div class="card-header">
      <div class="flex items-center gap-2">
        <Icon name="ph:broadcast" class="text-error" />
        <h3 class="text-sm font-medium text-text-primary">{{ t('remotePanic.title') }}</h3>
      </div>
      <span v-if="state" class="text-xs" :class="state.remote.armed ? 'text-success' : 'text-text-muted'">
        {{
          state.remote.armed && state.remote.armedAt
            ? t('remotePanic.armedSince', { date: new Date(state.remote.armedAt).toLocaleString() })
            : t('remotePanic.notArmed')
        }}
      </span>
    </div>

    <div class="card-body space-y-3">
      <p class="text-xs text-text-muted">{{ t('remotePanic.intro') }}</p>
      <p class="text-xs text-text-muted">{{ t('remotePanic.oneShot') }}</p>

      <div v-if="error" class="text-xs px-3 py-2 rounded border border-error/30 bg-error/10 text-error">
        {{ error }}
      </div>

      <p v-if="state?.isEncrypted" class="flex items-center gap-1.5 text-xs text-warning">
        <Icon name="ph:warning" class="shrink-0" />
        {{ t('remotePanic.encrypted') }}
      </p>
      <div v-else-if="state" class="flex flex-wrap gap-2">
        <button type="button" class="btn text-xs" :disabled="loading" @click="openArm()">
          {{ state.remote.armed ? t('remotePanic.rearm') : t('remotePanic.arm') }}
        </button>
        <button
          v-if="state.remote.armed"
          type="button"
          class="btn text-xs text-error"
          :disabled="loading"
          @click="disarm()"
        >
          {{ t('remotePanic.disarm') }}
        </button>
      </div>

      <!-- Watchdog: the server fires the trigger itself once cut off -->
      <div v-if="state" class="pt-3 border-t border-border space-y-3">
        <div>
          <h4 class="text-sm font-medium text-text-primary">{{ t('remotePanic.auto.title') }}</h4>
          <p class="text-xs text-text-muted mt-1">{{ t('remotePanic.auto.intro') }}</p>
        </div>

        <div
          v-if="autoMessage"
          class="text-xs px-3 py-2 rounded border"
          :class="autoMessage.ok ? 'border-success/30 bg-success/10 text-success' : 'border-error/30 bg-error/10 text-error'"
        >
          {{ autoMessage.text }}
        </div>

        <div class="space-y-1">
          <label class="flex items-center gap-2 text-sm text-text-primary">
            <input v-model="auto.offline" type="checkbox" :disabled="savingAuto" />
            {{ t('remotePanic.auto.offline') }}
          </label>
          <div v-if="auto.offline" class="flex items-center gap-2 ps-6">
            <label for="watchdogOfflineMinutes" class="text-xs text-text-muted">
              {{ t('remotePanic.auto.offlineMinutes') }}
            </label>
            <input
              id="watchdogOfflineMinutes"
              v-model.number="auto.offlineMinutes"
              type="number"
              :min="WATCHDOG_MIN_OFFLINE_MINUTES"
              :max="WATCHDOG_MAX_OFFLINE_MINUTES"
              :disabled="savingAuto"
              class="w-24 bg-bg-tertiary border border-border rounded px-2 py-1 text-sm focus:outline-none focus:border-white transition-colors"
            />
          </div>
          <p class="text-xs text-text-muted ps-6">{{ t('remotePanic.auto.offlineHint') }}</p>
        </div>

        <div class="space-y-1">
          <label class="flex items-center gap-2 text-sm text-text-primary">
            <input v-model="auto.ipChange" type="checkbox" :disabled="savingAuto" />
            {{ t('remotePanic.auto.ipChange') }}
          </label>
          <p class="text-xs text-text-muted ps-6">{{ t('remotePanic.auto.ipHint') }}</p>
          <p v-if="state.watchdog.ipRecordedAt" class="flex flex-wrap items-center gap-x-2 text-xs text-text-muted ps-6">
            {{ t('remotePanic.auto.ipRecorded', { date: new Date(state.watchdog.ipRecordedAt).toLocaleString() }) }}
            <button
              type="button"
              class="underline hover:text-text-primary"
              :disabled="savingAuto"
              @click="saveAuto(true)"
            >
              {{ t('remotePanic.auto.recordIp') }}
            </button>
          </p>
        </div>

        <p v-if="autoOn && !state.remote.armed" class="flex items-center gap-1.5 text-xs text-warning">
          <Icon name="ph:warning" class="shrink-0" />
          {{ t('remotePanic.auto.notArmed') }}
        </p>
        <p class="text-xs text-text-muted">{{ t('remotePanic.auto.restoreNote') }}</p>

        <button type="button" class="btn text-xs" :disabled="savingAuto || !autoValid" @click="saveAuto()">
          {{ t('remotePanic.auto.save') }}
        </button>
      </div>
    </div>

    <!-- Panic password, asked once to arm -->
    <Teleport to="body">
      <div
        v-if="showArm"
        class="fixed inset-0 bg-scrim/80 flex items-center justify-center z-50 p-4"
        @click.self="showArm = false"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="remotePanicArmTitle"
          class="bg-bg-secondary border border-error/30 rounded-lg p-6 max-w-md w-full"
        >
          <h3 id="remotePanicArmTitle" class="text-lg font-bold text-text-primary mb-3">{{ t('remotePanic.armTitle') }}</h3>
          <p class="text-text-muted text-sm mb-2">{{ t('remotePanic.armText') }}</p>
          <p v-if="state?.remote.armed" class="text-warning text-sm mb-2">{{ t('remotePanic.rearmNote') }}</p>

          <div class="my-4">
            <label for="panicPasswordArm" class="block text-xs font-medium text-text-muted mb-2">
              {{ t('admin.panic.password') }}
            </label>
            <input
              id="panicPasswordArm"
              v-model="panicPassword"
              type="password"
              autocomplete="off"
              class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-error transition-colors"
              :placeholder="t('admin.panic.passwordPlaceholder')"
              @keyup.enter="arm()"
            />
          </div>

          <div v-if="armError" class="text-error text-sm mb-4">{{ armError }}</div>

          <div class="flex gap-3">
            <button
              type="button"
              class="flex-1 bg-bg-tertiary text-text-secondary text-sm font-medium py-2.5 rounded hover:bg-bg-tertiary/80 transition-colors"
              @click="showArm = false"
            >
              {{ t('common.cancel') }}
            </button>
            <button
              type="button"
              class="flex-1 bg-error text-paper text-sm font-bold py-2.5 rounded hover:bg-error/90 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              :disabled="loading || !panicPassword"
              @click="arm()"
            >
              <Icon v-if="loading" name="ph:circle-notch" class="animate-spin" />
              {{ loading ? t('remotePanic.arming') : t('remotePanic.arm') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- The link, shown once: closing it loses the token for good -->
    <Teleport to="body">
      <div v-if="token" class="fixed inset-0 bg-scrim/80 flex items-center justify-center z-50 p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="remotePanicLinkTitle"
          class="bg-bg-secondary border border-error/30 rounded-lg p-6 max-w-xl w-full"
        >
          <div class="flex items-center gap-3 mb-3">
            <Icon name="ph:warning-octagon" class="text-error text-3xl shrink-0" />
            <h3 id="remotePanicLinkTitle" class="text-lg font-bold text-text-primary">{{ t('remotePanic.linkTitle') }}</h3>
          </div>
          <p class="text-error text-sm mb-4">{{ t('remotePanic.linkWarning') }}</p>

          <div v-for="item in secrets" :key="item.id" class="mb-4">
            <div class="flex items-center justify-between mb-1">
              <span class="text-xs font-medium text-text-muted">{{ item.label }}</span>
              <button type="button" class="text-xs text-text-muted hover:text-text-primary flex items-center gap-1" @click="copy(item.id, item.value)">
                <Icon :name="copied === item.id ? 'ph:check' : 'ph:copy'" />
                {{ copied === item.id ? t('remotePanic.copied') : t('remotePanic.copy') }}
              </button>
            </div>
            <pre class="bg-bg-tertiary border border-border rounded px-3 py-2 text-xs whitespace-pre-wrap break-all select-all" dir="ltr">{{ item.value }}</pre>
          </div>

          <button
            type="button"
            class="w-full bg-bg-tertiary text-text-primary text-sm font-medium py-2.5 rounded hover:bg-bg-tertiary/80 transition-colors"
            @click="token = ''"
          >
            {{ t('remotePanic.done') }}
          </button>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { emergencyCommand, emergencyLink } from '~~/shared/utils/remotePanic';
import {
  WATCHDOG_DEFAULT_OFFLINE_MINUTES,
  WATCHDOG_MAX_OFFLINE_MINUTES,
  WATCHDOG_MIN_OFFLINE_MINUTES,
  parseOfflineMinutes,
} from '~~/shared/utils/panicWatchdog';

interface WatchdogStatus {
  offlineMinutes: number;
  ipChange: boolean;
  ipRecordedAt: string | null;
}

interface PanicStatus {
  isEncrypted: boolean;
  encryptedAt: string | null;
  remote: { armed: boolean; armedAt: string | null };
  watchdog: WatchdogStatus;
}

const { t } = useI18n();

const state = ref<PanicStatus | null>(null);
const loading = ref(false);
const error = ref('');
const showArm = ref(false);
const armError = ref('');
const panicPassword = ref('');
// Only ever held here, until the admin closes the dialog
const token = ref('');
const copied = ref('');

const secrets = computed(() => {
  const origin = window.location.origin;
  return [
    { id: 'link', label: t('remotePanic.link'), value: emergencyLink(origin, token.value) },
    { id: 'command', label: t('remotePanic.command'), value: emergencyCommand(origin, token.value) },
  ];
});

// Watchdog form, filled from the saved rules
const auto = reactive({
  offline: false,
  offlineMinutes: WATCHDOG_DEFAULT_OFFLINE_MINUTES,
  ipChange: false,
});
const savingAuto = ref(false);
const autoMessage = ref<{ ok: boolean; text: string } | null>(null);
const autoOn = computed(() => auto.offline || auto.ipChange);
const autoValid = computed(
  () => !auto.offline || (auto.offlineMinutes > 0 && parseOfflineMinutes(auto.offlineMinutes) !== null)
);

function fillAuto(watchdog: WatchdogStatus) {
  auto.offline = watchdog.offlineMinutes > 0;
  if (watchdog.offlineMinutes > 0) auto.offlineMinutes = watchdog.offlineMinutes;
  auto.ipChange = watchdog.ipChange;
}

async function saveAuto(recordIp = false) {
  if (savingAuto.value || !autoValid.value || !state.value) return;
  savingAuto.value = true;
  autoMessage.value = null;
  try {
    const watchdog = await $fetch<WatchdogStatus>('/api/admin/panic/watchdog', {
      method: 'PUT',
      body: {
        offlineMinutes: auto.offline ? auto.offlineMinutes : 0,
        ipChange: auto.ipChange,
        recordIp,
      },
    });
    state.value.watchdog = watchdog;
    fillAuto(watchdog);
    autoMessage.value = { ok: true, text: t('remotePanic.auto.saved') };
  } catch (err) {
    autoMessage.value = { ok: false, text: apiErrorMessage(err) || t('remotePanic.auto.failed') };
  } finally {
    savingAuto.value = false;
  }
}

async function load() {
  try {
    state.value = await $fetch<PanicStatus>('/api/admin/panic');
    fillAuto(state.value.watchdog);
  } catch (err) {
    console.error('Failed to fetch panic state:', err);
  }
}
onMounted(load);

function openArm() {
  panicPassword.value = '';
  armError.value = '';
  showArm.value = true;
}

async function arm() {
  if (!panicPassword.value || loading.value) return;
  loading.value = true;
  armError.value = '';
  try {
    const result = await $fetch<{ armedAt: string; token: string }>('/api/admin/panic/remote', {
      method: 'POST',
      body: { panicPassword: panicPassword.value },
    });
    token.value = result.token;
    showArm.value = false;
    panicPassword.value = '';
    await load();
  } catch (err) {
    armError.value = apiErrorMessage(err) || t('remotePanic.armFailed');
  } finally {
    loading.value = false;
  }
}

async function disarm() {
  if (!await requestConfirmation(t('remotePanic.disarmConfirm'))) return;
  loading.value = true;
  error.value = '';
  try {
    await $fetch('/api/admin/panic/remote', { method: 'DELETE' });
    await load();
  } catch (err) {
    error.value = apiErrorMessage(err) || t('remotePanic.disarmFailed');
  } finally {
    loading.value = false;
  }
}

async function copy(id: string, value: string) {
  await navigator.clipboard.writeText(value);
  copied.value = id;
}
</script>
