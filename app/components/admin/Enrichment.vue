<template>
  <div class="space-y-6">
    <div class="card">
      <div class="card-header">
        <div class="flex items-center gap-2">
          <Icon name="ph:database" />
          <h3>{{ t('enrichment.metadata.title') }}</h3>
        </div>
      </div>
      <div class="card-body">
        <p class="mb-5 text-sm text-text-secondary">{{ t('enrichment.metadata.description') }}</p>
        <template v-if="settings">
          <section class="mb-4 rounded-lg border border-warning/40 bg-warning/10 p-4">
            <h4 class="flex items-start gap-2 font-semibold text-warning">
              <Icon name="ph:warning-fill" class="mt-0.5 shrink-0 text-xl" aria-hidden="true" />
              {{ t('enrichment.animation.caution') }}
            </h4>
            <p class="mt-2 text-sm leading-relaxed text-text-primary">{{ t('enrichment.animation.disclosure') }}</p>
          </section>
          <SettingsGroup v-for="source in animationProviders" :key="source"
            :label="animationNames[source]" :description="t(`enrichment.animation.${source}`)">
            <div class="flex items-center gap-3">
              <ToggleSwitch v-model="draft[source]" :aria-label="animationNames[source]" :disabled="saving" />
              <span class="text-xs text-text-muted">{{ t(draft[source] ? 'common.enabled' : 'common.disabled') }}</span>
            </div>
          </SettingsGroup>
          <SettingsGroup :label="t('enrichment.tmdb.title')" :description="t('enrichment.tmdb.description')">
            <div class="space-y-3">
              <p class="text-sm text-text-primary">{{ providerStatus }}</p>
              <p v-if="settings.tmdbAdminOverride === 'unreadable'" class="text-sm text-warning">
                {{ t('enrichment.tmdb.unreadableOverride') }}
              </p>
              <p v-else-if="settings.tmdbAdminOverride === 'unavailable'" class="text-sm text-warning">
                {{ t('enrichment.settingsUnavailable') }}
              </p>
              <label class="block space-y-1">
                <span class="text-xs text-text-muted">{{ t('enrichment.tmdb.key') }}</span>
                <input
                  v-model="tmdbKey"
                  type="password"
                  autocomplete="new-password"
                  class="input w-full"
                  :placeholder="t('enrichment.tmdb.keyPlaceholder')"
                  :disabled="saving"
                />
              </label>
              <div class="flex flex-wrap gap-2">
                <button type="button" class="btn btn-primary !py-2 text-xs" :disabled="saving || !tmdbKey.trim()" @click="saveKey">
                  {{ saving ? t('common.loading') : t('enrichment.tmdb.saveKey') }}
                </button>
                <button v-if="settings.tmdbAdminOverride === 'readable' || settings.tmdbAdminOverride === 'unreadable'" type="button" class="btn btn-secondary !py-2 text-xs" :disabled="saving" @click="clearKey">
                  {{ t('enrichment.tmdb.clearKey') }}
                </button>
              </div>
            </div>
          </SettingsGroup>

          <SettingsGroup :label="t('enrichment.posters')">
            <div class="flex items-center gap-3">
              <ToggleSwitch v-model="draft.posters" :aria-label="t('enrichment.posters')" :disabled="saving || !settings.tmdbConfigured" />
              <span class="text-xs text-text-muted">{{ t(draft.posters ? 'common.enabled' : 'common.disabled') }}</span>
            </div>
          </SettingsGroup>
          <SettingsGroup :label="t('enrichment.banners')">
            <div class="flex items-center gap-3">
              <ToggleSwitch v-model="draft.banners" :aria-label="t('enrichment.banners')" :disabled="saving || !settings.tmdbConfigured" />
              <span class="text-xs text-text-muted">{{ t(draft.banners ? 'common.enabled' : 'common.disabled') }}</span>
            </div>
          </SettingsGroup>
          <p class="text-xs text-text-muted">{{ t('enrichment.scanDisclosure') }}</p>
          <SettingsGroup :label="t('enrichment.rateLimit')" :description="t('enrichment.rateLimitDescription')">
            <input v-model.number="draft.rateLimit" type="number" min="1" step="1" class="input w-36" :disabled="saving" :aria-label="t('enrichment.rateLimit')" />
          </SettingsGroup>
          <SettingsGroup :label="t('enrichment.credits')" :description="t('enrichment.creditsDescription')">
            <div class="flex items-center gap-3">
              <ToggleSwitch v-model="draft.creditsVisible" :aria-label="t('enrichment.credits')" :disabled="saving" />
              <span class="text-xs text-text-muted">{{ t(draft.creditsVisible ? 'common.enabled' : 'common.disabled') }}</span>
            </div>
          </SettingsGroup>

          <p v-if="message" role="status" class="mt-4 text-sm" :class="message.ok ? 'text-success' : 'text-error'">{{ message.text }}</p>
          <button type="button" class="btn btn-primary mt-5 w-full" :disabled="saving || unchanged || !validRate" @click="save">
            {{ saving ? t('common.loading') : t('common.save') }}
          </button>
        </template>
        <div v-else-if="settingsError" role="alert" class="space-y-3 text-sm text-error">
          <p>{{ t('enrichment.settingsUnavailable') }}</p>
          <button type="button" class="btn btn-secondary !py-2 text-xs" @click="refreshSettings()">
            {{ t('torrents.list.retry') }}
          </button>
        </div>
        <span v-else class="text-xs text-text-muted">{{ t('common.loading') }}</span>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <Icon name="ph:arrows-clockwise" />
            <h3>{{ t('enrichment.scanStatus.title') }}</h3>
          </div>
          <span class="rounded px-2 py-1 text-xs font-medium" :class="scanPillClass">
            {{ scanStateLabel }}
          </span>
        </div>
      </div>
      <div class="card-body space-y-5">
        <div class="space-y-2">
          <p v-if="scanModeLabel" class="text-sm font-medium text-text-primary">{{ scanModeLabel }}</p>
          <p class="text-sm text-text-secondary">{{ scanDescription }}</p>
        </div>

        <template v-if="activeScan">
          <div class="space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-text-secondary">
              <span>{{ scanProgressLabel }}</span>
              <span v-if="activeScan.state !== 'failed'">{{ t('enrichment.scanStatus.added', { count: activeScan.added }) }}</span>
            </div>
            <progress
              class="h-2 w-full overflow-hidden rounded-full accent-[var(--site-tone)]"
              :value="Math.min(activeScan.processed, Math.max(activeScan.total, 1))"
              :max="Math.max(activeScan.total, 1)"
              :aria-label="scanProgressLabel"
            />
          </div>
        </template>

        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="btn btn-secondary !py-2 text-xs"
            :disabled="changingPause || !scanStatus"
            @click="setPaused(!scanStatus?.paused)"
          >
            <Icon :name="changingPause ? 'ph:circle-notch' : scanStatus?.paused ? 'ph:play' : 'ph:pause'" :class="{ 'animate-spin': changingPause }" />
            {{ scanStatus?.paused ? t('enrichment.scanStatus.resume') : t('enrichment.scanStatus.pause') }}
          </button>
          <button type="button" class="btn btn-secondary !py-2 text-xs" :disabled="busy || changingPause || !canScan" @click="scan">
            <Icon :name="busy ? 'ph:circle-notch' : 'ph:magnifying-glass'" :class="{ 'animate-spin': busy }" />
            {{ t('enrichment.scan') }}
          </button>
        </div>
        <p class="text-xs text-text-muted">{{ t('enrichment.scanStatus.pauseHint') }}</p>
        <p v-if="scanMessage" role="status" class="text-sm" :class="scanMessage.ok ? 'text-success' : 'text-error'">{{ scanMessage.text }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { DEFAULT_ARTWORK_CREDITS_VISIBLE, DEFAULT_ARTWORK_RELEASES_PER_HOUR } from '~~/shared/utils/artworkEnrichment';
import { animationNames, animationProviders, type AnimationProvider } from '~~/shared/utils/animation';

interface Settings extends Record<AnimationProvider, boolean> {
  posters: boolean;
  banners: boolean;
  rateLimit: number;
  creditsVisible: boolean;
  tmdbConfigured: boolean;
  tmdbSource: 'admin' | 'runtime' | 'none';
  tmdbAdminOverride: 'none' | 'readable' | 'unreadable' | 'unavailable';
}
type Backfill =
  | { status: 'completed' | 'provider_rate_limited'; added: number }
  | { status: 'quota_reached'; nextRunAfterSeconds: number }
  | { status: 'busy'; nextRunAfterSeconds: number }
  | { status: 'incomplete'; added: number }
  | { status: 'paused' };

interface Scan {
  mode: 'manual' | 'automatic';
  state: 'running' | 'completed' | 'paused' | 'rate_limited' | 'failed' | 'incomplete';
  reason?: 'window' | 'quota' | 'retry';
  processed: number;
  total: number;
  added: number;
  startedAt: string;
  finishedAt?: string;
}

interface ScanStatus {
  paused: boolean;
  scan: Scan | null;
  progressUnavailable?: true;
}

const { t } = useI18n();
const { data: settings, error: settingsError, refresh: refreshSettings } = await useFetch<Settings>('/api/admin/artwork-enrichment/settings');
const draft = reactive({
  anilist: false,
  tvmaze: false,
  posters: false,
  banners: false,
  rateLimit: DEFAULT_ARTWORK_RELEASES_PER_HOUR,
  creditsVisible: DEFAULT_ARTWORK_CREDITS_VISIBLE,
});
const tmdbKey = ref('');
const saving = ref(false);
const busy = ref(false);
const changingPause = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);
const scanMessage = ref<{ ok: boolean; text: string } | null>(null);
const { data: scanStatus, error: scanStatusError, refresh: refreshScanStatus } = await useFetch<ScanStatus>('/api/admin/artwork-enrichment/scan', {
  server: false,
});
let scanPoll: ReturnType<typeof setInterval> | undefined;
const settingsInitialized = ref(false);

function syncDraft(value: Settings) {
  Object.assign(draft, {
    anilist: value.anilist,
    tvmaze: value.tvmaze,
    posters: value.posters,
    banners: value.banners,
    rateLimit: value.rateLimit,
    creditsVisible: value.creditsVisible,
  });
}

watch(settings, value => {
  if (value && !settingsInitialized.value) {
    syncDraft(value);
    settingsInitialized.value = true;
  }
}, { immediate: true });

const validRate = computed(() => Number.isSafeInteger(draft.rateLimit) && draft.rateLimit > 0);
const unchanged = computed(() => !settings.value || (
  animationProviders.every(source => draft[source] === settings.value?.[source])
  && draft.posters === settings.value.posters && draft.banners === settings.value.banners
  && draft.rateLimit === settings.value.rateLimit && draft.creditsVisible === settings.value.creditsVisible
));
const canScan = computed(() => Boolean(
  settings.value?.tmdbConfigured && unchanged.value && (draft.posters || draft.banners)
  && scanStatus.value && !scanStatus.value.paused && !scanStatus.value.progressUnavailable
  && scanStatus.value.scan?.state !== 'running',
));
const providerStatus = computed(() => {
  const source = settings.value?.tmdbSource;
  return source === 'admin' ? t('enrichment.tmdb.adminKey')
    : source === 'runtime' ? t('enrichment.tmdb.runtimeKey')
      : t('enrichment.tmdb.notConfigured');
});
const activeScan = computed(() => scanStatus.value?.scan ?? null);
const scanStateLabel = computed(() => {
  if (!scanStatus.value) return t(scanStatusError.value ? 'enrichment.failed' : 'common.loading');
  const state = activeScan.value?.state;
  if (scanStatus.value?.paused && state === 'running') return t('enrichment.scanStatus.suspending');
  if (scanStatus.value?.paused || state === 'paused') return t('enrichment.scanStatus.states.paused');
  if (scanStatus.value.progressUnavailable) return t('enrichment.scanStatus.unavailable');
  if (!state) return t('enrichment.scanStatus.idle');
  return t(`enrichment.scanStatus.states.${state}`);
});
const scanModeLabel = computed(() => {
  if (!scanStatus.value || scanStatus.value.progressUnavailable) return '';
  if (!activeScan.value) return t('enrichment.scanStatus.modeNone');
  return t(`enrichment.scanStatus.modes.${activeScan.value.mode}`);
});
const scanDescription = computed(() => {
  if (!scanStatus.value) return '';
  if (scanStatus.value.progressUnavailable) return t('enrichment.scanStatus.unavailableDescription');
  if (scanStatus.value?.paused && activeScan.value?.state === 'running') return t('enrichment.scanStatus.suspendingDescription');
  if (scanStatus.value?.paused) return t('enrichment.scanStatus.pausedDescription');
  if (!activeScan.value) return t('enrichment.scanStatus.idleDescription');
  if (activeScan.value.state === 'incomplete') return t('enrichment.scanStatus.incompleteDescription');
  return t(`enrichment.scanStatus.descriptions.${activeScan.value.state}`);
});
const scanProgressLabel = computed(() => {
  const scan = activeScan.value;
  if (!scan) return '';
  return scan.total > 0
    ? t('enrichment.scanStatus.progress', { processed: scan.processed, total: scan.total })
    : t('enrichment.scanStatus.progressUnknown', { processed: scan.processed });
});
const scanPillClass = computed(() => {
  const state = activeScan.value?.state;
  if (scanStatus.value?.paused || state === 'paused') return 'bg-warning/15 text-warning';
  if (state === 'failed') return 'bg-danger/15 text-danger';
  if (state === 'running') return 'bg-success/15 text-success';
  return 'bg-bg-tertiary text-text-muted';
});

async function refreshScan() {
  if (changingPause.value) return;
  try {
    await refreshScanStatus();
  } catch {
    // The status panel is non-blocking: the next quiet poll will retry.
  }
}

onMounted(() => {
  scanPoll = setInterval(() => {
    if (!document.hidden) void refreshScan();
  }, 4_000);
});

onUnmounted(() => {
  if (scanPoll) clearInterval(scanPoll);
});

async function put(body: Record<string, unknown>) {
  const next = await $fetch<Settings>('/api/admin/artwork-enrichment/settings', {
    method: 'PUT', body,
  });
  if (settings.value) settings.value = { ...settings.value, ...next };
  return next;
}

async function save() {
  if (!validRate.value || !settings.value || saving.value) return;
  const creditsChanged = draft.creditsVisible !== settings.value.creditsVisible || draft.tvmaze !== settings.value.tvmaze;
  saving.value = true;
  message.value = null;
  try {
    const changed = animationProviders.filter(source => draft[source] !== settings.value?.[source]);
    const enabling = changed.filter(source => draft[source]);
    const sources = enabling.map(source => animationNames[source]).join(', ');
    if (enabling.length && !await requestConfirmation(t('enrichment.animation.confirm', { sources }))) {
      for (const source of enabling) draft[source] = false;
      return;
    }
    // Do not re-enable a provider another admin disabled while this page was open.
    const { posters, banners, rateLimit, creditsVisible } = draft;
    const next = await put({
      posters, banners, rateLimit, creditsVisible,
      ...Object.fromEntries(changed.map(source => [source, draft[source]])),
    });
    syncDraft(next);
    if (creditsChanged) await refreshNuxtData('shared:/api/branding');
    message.value = { ok: true, text: t('enrichment.saved') };
  } catch {
    message.value = { ok: false, text: t('enrichment.failed') };
  } finally { saving.value = false; }
}

async function saveKey() {
  if (saving.value || !tmdbKey.value.trim()) return;
  saving.value = true;
  message.value = null;
  try {
    await put({ tmdbKey: tmdbKey.value.trim() });
    tmdbKey.value = '';
    message.value = { ok: true, text: t('enrichment.tmdb.saved') };
  } catch {
    message.value = { ok: false, text: t('enrichment.failed') };
  } finally { saving.value = false; }
}

async function clearKey() {
  if (saving.value) return;
  saving.value = true;
  message.value = null;
  try {
    await put({ tmdbKey: null });
    message.value = { ok: true, text: t('enrichment.tmdb.cleared') };
  } catch {
    message.value = { ok: false, text: t('enrichment.failed') };
  } finally { saving.value = false; }
}

async function scan() {
  if (busy.value || changingPause.value || scanStatus.value?.paused) return;
  busy.value = true;
  scanMessage.value = null;
  try {
    const result = await $fetch<Backfill>('/api/admin/artwork-enrichment/backfill', { method: 'POST', body: {} });
    if (result.status === 'quota_reached') scanMessage.value = { ok: false, text: t('enrichment.quotaReached', { minutes: Math.ceil(result.nextRunAfterSeconds / 60) }) };
    else if (result.status === 'busy') scanMessage.value = { ok: false, text: t('enrichment.scanStatus.busy') };
    else if (result.status === 'provider_rate_limited') scanMessage.value = { ok: false, text: t('enrichment.providerRateLimited', { count: result.added }) };
    else if (result.status === 'paused') scanMessage.value = { ok: false, text: t('enrichment.scanStatus.manualPaused') };
    else if (result.status === 'incomplete') scanMessage.value = { ok: true, text: t('enrichment.scanStatus.incompleteManual', { count: result.added }) };
    else scanMessage.value = { ok: true, text: t('enrichment.scanned', { count: result.added }) };
    await refreshScan();
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode;
    scanMessage.value = { ok: false, text: t(statusCode === 423 ? 'enrichment.scanBlocked' : 'enrichment.scanFailed') };
  } finally { busy.value = false; }
}

async function setPaused(paused: boolean) {
  if (changingPause.value) return;
  changingPause.value = true;
  scanMessage.value = null;
  try {
    const result = await $fetch<Pick<ScanStatus, 'paused'>>('/api/admin/artwork-enrichment/scan', { method: 'PUT', body: { paused, previous: scanStatus.value?.paused } });
    scanStatus.value = { scan: null, ...scanStatus.value, paused: result.paused };
  } catch {
    scanMessage.value = { ok: false, text: t('enrichment.scanStatus.pauseFailed') };
  } finally { changingPause.value = false; }
  await refreshScan();
}
</script>
