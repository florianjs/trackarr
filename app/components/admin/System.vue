<template>
  <div class="space-y-6">
    <!-- Version & Updates Section -->
    <div class="card">
      <div class="card-header">
        <div class="flex items-center gap-2">
          <Icon name="ph:package" class="text-text-muted" />
          <h3
            class="text-sm font-medium text-text-primary"
          >
            {{ t('admin.system.versionTitle') }}
          </h3>
        </div>
      </div>
      <div class="card-body space-y-4">
        <!-- Current Version -->
        <div class="flex items-center justify-between">
          <div>
            <p class="text-sm font-medium text-text-primary">{{ t('admin.system.currentVersion') }}</p>
            <p class="text-xs text-text-muted mt-0.5">
              {{ t('admin.system.installedVersion') }}
            </p>
          </div>
          <div class="flex items-center gap-2">
            <span
              class="px-3 py-1.5 bg-bg-tertiary border border-border rounded font-mono text-sm text-text-primary"
            >
              v{{ versionInfo?.currentVersion || '...' }}
            </span>
            <button
              @click="checkUpdates"
              :disabled="checkingUpdates"
              class="p-2 bg-bg-tertiary border border-border rounded hover:border-white/20 transition-colors disabled:opacity-50"
              :title="t('admin.system.checkUpdates')"
            >
              <Icon
                name="ph:arrows-clockwise"
                :class="['text-text-muted', checkingUpdates && 'animate-spin']"
              />
            </button>
          </div>
        </div>

        <!-- Security update: red, and it says so -->
        <div
          v-if="versionInfo?.securityUpdate && versionInfo.latestRelease"
          role="alert"
          class="p-4 bg-error/10 border border-error/40 rounded-lg space-y-3"
        >
          <div class="flex flex-wrap items-center gap-2">
            <Icon name="ph:shield-warning-fill" class="text-error" />
            <p class="text-sm font-semibold text-error">
              {{ t('updates.card.securityTitle', { version: versionInfo.latestRelease.version }) }}
            </p>
            <span class="px-2 py-0.5 rounded-full bg-error text-white text-2xs font-bold uppercase tracking-wide">
              {{ t('updates.card.important') }}
            </span>
          </div>
          <p class="text-xs text-text-primary">{{ t('updates.card.securityText') }}</p>
          <div class="text-xs text-text-muted">
            <p>{{ t('updates.card.securityReleases') }}</p>
            <ul class="mt-1 space-y-0.5">
              <li v-for="release in versionInfo.securityReleases" :key="release.version">
                <a :href="release.url" target="_blank" rel="noopener" class="inline-flex items-center gap-1 text-error hover:underline">
                  {{ release.version }}
                  <span v-if="release.publishedAt" class="text-text-muted">({{ formatDate(release.publishedAt) }})</span>
                  <Icon name="ph:arrow-square-out" class="text-xs" />
                </a>
              </li>
            </ul>
          </div>
        </div>

        <!-- Update Available -->
        <div
          v-else-if="versionInfo?.updateAvailable && versionInfo.latestRelease"
          class="p-4 bg-success/10 border border-success/30 rounded-lg space-y-3"
        >
          <div class="flex items-center gap-2">
            <Icon name="ph:arrow-circle-up" class="text-success" />
            <p class="text-sm font-medium text-success">
              {{ t('admin.system.updateAvailable', { version: versionInfo.latestRelease.version }) }}
            </p>
          </div>
          <p class="text-xs text-text-muted">
            {{ t('admin.system.published', { date: formatDate(versionInfo.latestRelease.publishedAt) }) }}
          </p>
          <a
            :href="versionInfo.latestRelease.url"
            target="_blank"
            class="inline-flex items-center gap-1 text-xs text-text-muted hover:text-text-primary"
          >
            {{ t('admin.system.viewChangelog') }}
            <Icon name="ph:arrow-square-out" class="text-xs" />
          </a>
        </div>

        <!-- No Update -->
        <div
          v-else-if="versionInfo && !versionInfo.updateAvailable"
          class="p-4 bg-bg-tertiary border border-border rounded-lg"
        >
          <div class="flex items-center gap-2">
            <Icon name="ph:check-circle" class="text-success" />
            <p class="text-sm text-text-muted">
              {{ t('admin.system.upToDate') }}
            </p>
          </div>
        </div>

        <!-- A missed release needs a manual step: say so before the commands -->
        <div
          v-if="versionInfo?.actionRequired"
          class="flex items-start gap-2 p-3 bg-leech/10 border border-leech/30 rounded-lg"
        >
          <Icon name="ph:list-checks" class="text-leech mt-0.5" aria-hidden="true" />
          <div class="text-xs space-y-1">
            <p class="font-semibold text-leech">
              {{ t('updates.card.actionTitle', { versions: actionVersions }) }}
            </p>
            <p class="text-text-primary">{{ t('updates.card.actionText') }}</p>
          </div>
        </div>

        <!-- What changed since the installed version, oldest first -->
        <section v-if="versionInfo?.updateAvailable" class="space-y-2" :aria-label="t('updates.missed.title')">
          <h4 class="text-xs font-semibold text-text-primary">{{ t('updates.missed.title') }}</h4>
          <p class="text-xs text-text-muted">{{ t('updates.missed.intro') }}</p>
          <p v-if="releasesLoading" class="text-xs text-text-muted">{{ t('updates.missed.loading') }}</p>
          <details
            v-for="release in missed"
            :key="release.version"
            :open="release.actionRequired || release.security"
            class="group border border-border rounded-lg bg-bg-tertiary/40"
          >
            <summary class="flex flex-wrap items-center gap-2 px-3 py-2 cursor-pointer select-none">
              <Icon name="ph:caret-right" class="rtl:-scale-x-100 text-text-muted transition-transform group-open:rotate-90 rtl:group-open:-rotate-90" aria-hidden="true" />
              <span class="font-mono text-sm text-text-primary">{{ release.version }}</span>
              <span v-if="release.publishedAt" class="text-xs text-text-muted">{{ formatDate(release.publishedAt) }}</span>
              <span
                v-if="release.security"
                class="px-2 py-0.5 rounded-full bg-error text-white text-2xs font-bold uppercase tracking-wide"
              >{{ t('updates.missed.securityBadge') }}</span>
              <span
                v-if="release.actionRequired"
                class="px-2 py-0.5 rounded-full bg-leech text-white text-2xs font-bold uppercase tracking-wide"
              >{{ t('updates.missed.actionBadge') }}</span>
            </summary>
            <div class="px-3 pb-3 space-y-3">
              <div v-if="release.upgradeNotes" class="p-3 bg-leech/10 border border-leech/30 rounded-lg">
                <p class="text-xs font-semibold text-leech mb-1">{{ t('updates.missed.beforeUpdating') }}</p>
                <ClientOnly>
                  <!-- Sanitized by renderMarkdown (DOMPurify) -->
                  <div class="release-notes text-xs leading-5 text-text-secondary" v-html="renderNotes(release.upgradeNotes)" />
                </ClientOnly>
              </div>
              <ClientOnly>
                <div v-if="release.otherNotes" class="release-notes text-xs leading-5 text-text-secondary" v-html="renderNotes(release.otherNotes)" />
                <p v-else-if="!release.upgradeNotes" class="text-xs text-text-muted">{{ t('updates.missed.empty') }}</p>
              </ClientOnly>
              <a
                :href="release.url"
                target="_blank"
                rel="noopener"
                class="inline-flex items-center gap-1 text-xs text-text-muted hover:text-text-primary"
              >
                {{ t('updates.missed.openOnGithub') }}
                <Icon name="ph:arrow-square-out" class="text-xs" />
              </a>
            </div>
          </details>
        </section>

        <!-- Update from this page: an agent on the server does it (opt-in at install) -->
        <section
          v-if="web && webVisible"
          class="p-4 bg-bg-tertiary/40 border border-border rounded-lg space-y-3"
          :aria-label="t('updates.web.title')"
        >
          <div class="flex items-center gap-2">
            <Icon name="ph:cloud-arrow-down" class="text-text-muted" aria-hidden="true" />
            <h4 class="text-xs font-semibold text-text-primary">{{ t('updates.web.title') }}</h4>
          </div>

          <!-- On its way: the page keeps asking, also while the site restarts -->
          <div v-if="webBusy" role="status" class="flex items-start gap-2 text-xs">
            <Icon name="ph:circle-notch" class="animate-spin mt-0.5 text-text-primary" aria-hidden="true" />
            <div class="space-y-1">
              <p class="font-medium text-text-primary">
                {{ t('updates.web.running', { version: web.target ?? '' }) }}
              </p>
              <p class="text-text-muted">{{ progressText }}</p>
            </div>
          </div>

          <template v-else>
            <!-- How the last one ended -->
            <p v-if="web.state === 'done' && web.target && web.finishedAt" class="flex items-center gap-2 text-xs text-success">
              <Icon name="ph:check-circle" aria-hidden="true" />
              {{ t('updates.web.done', { version: web.target, date: formatDate(web.finishedAt) }) }}
            </p>
            <div
              v-else-if="web.state === 'failed'"
              role="alert"
              class="p-3 bg-error/10 border border-error/40 rounded-lg text-xs space-y-1"
            >
              <p class="font-semibold text-error">
                {{ web.target ? t('updates.web.failed', { version: web.target }) : t('updates.web.failedRequest') }}
              </p>
              <p class="text-text-primary">{{ failureText }}</p>
              <p class="text-text-muted">{{ t('updates.web.logHint', { command: LOG_COMMAND }) }}</p>
            </div>
            <p v-else-if="web.state === 'unanswered'" role="alert" class="text-xs text-leech">
              {{ t('updates.web.unanswered', { command: SERVICE_COMMAND }) }}
            </p>

            <template v-if="versionInfo?.updateAvailable && versionInfo.latestRelease">
              <!-- A manual step comes first: the button cannot do it -->
              <p v-if="versionInfo.actionRequired" class="text-xs text-leech">
                {{ t('updates.web.actionRequired') }}
              </p>
              <template v-else>
                <p class="text-xs text-text-muted">
                  {{ t('updates.web.intro', { version: versionInfo.latestRelease.version }) }}
                </p>
                <button v-if="!confirming" type="button" class="btn btn-primary" @click="openConfirm">
                  <Icon name="ph:arrow-circle-up" aria-hidden="true" />
                  {{ t('updates.web.button', { version: versionInfo.latestRelease.version }) }}
                </button>
                <!-- The password again (and the authenticator): a session is not enough -->
                <form v-else class="space-y-3 max-w-sm" @submit.prevent="startUpdate">
                  <label class="block">
                    <span class="block text-xs text-text-muted mb-1">{{ t('updates.web.passwordLabel') }}</span>
                    <input
                      v-model="password"
                      type="password"
                      autocomplete="current-password"
                      required
                      :disabled="starting"
                      class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm text-text-primary disabled:opacity-50"
                    />
                  </label>
                  <label v-if="needsCode" class="block">
                    <span class="block text-xs text-text-muted mb-1">{{ t('updates.web.codeLabel') }}</span>
                    <input
                      v-model="code"
                      type="text"
                      inputmode="numeric"
                      autocomplete="one-time-code"
                      maxlength="10"
                      required
                      :disabled="starting"
                      class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm font-mono text-text-primary disabled:opacity-50"
                    />
                  </label>
                  <p class="text-xs text-text-muted">{{ t('updates.web.confirmHint') }}</p>
                  <p class="text-xs text-text-muted">{{ t('updates.web.backupHint') }}</p>
                  <p v-if="startError" role="alert" class="text-xs text-error">{{ startError }}</p>
                  <div class="flex flex-wrap gap-2">
                    <button type="submit" class="btn btn-primary" :disabled="starting || !password || (needsCode && !code)">
                      {{ t('updates.web.confirm', { version: versionInfo.latestRelease.version }) }}
                    </button>
                    <button type="button" class="btn btn-secondary" :disabled="starting" @click="closeConfirm">
                      {{ t('updates.web.cancel') }}
                    </button>
                  </div>
                </form>
              </template>
            </template>
          </template>
        </section>

        <!-- Update Instructions -->
        <div v-if="instructionsVisible && updateScript" class="space-y-3">
          <p class="text-xs text-text-muted">
            {{ t('admin.system.updateIntro', { directory: updateDirectory }) }}
          </p>
          <div class="relative bg-bg-tertiary border border-border rounded-lg p-3">
            <button
              @click="copyCommand(updateScript)"
              class="absolute top-2 end-2 text-text-muted hover:text-text-primary"
              :title="t('common.copy')"
            >
              <Icon :name="copied ? 'ph:check' : 'ph:copy'" class="text-xs" />
            </button>
            <pre class="text-xs font-mono text-text-primary whitespace-pre-wrap break-all pe-6">{{ updateScript }}</pre>
          </div>
          <div
            class="flex items-start gap-2 p-3 bg-leech/10 border border-leech/30 rounded-lg"
          >
            <Icon name="ph:warning" class="text-leech mt-0.5" />
            <div class="text-xs text-leech space-y-1">
              <p>{{ t('admin.system.backupWarning') }}</p>
              <p>{{ t('admin.system.downtimeWarning') }}</p>
            </div>
          </div>
          <p v-if="web?.state === 'unavailable'" class="text-xs text-text-muted">
            {{ t('updates.web.enableHint') }}
          </p>
        </div>

        <button
          v-if="!versionInfo?.updateAvailable"
          @click="toggleUpdateInstructions"
          class="w-full bg-bg-tertiary border border-border text-xs font-bold py-2.5 rounded hover:border-white/20 transition-colors flex items-center justify-center gap-2"
        >
          <Icon name="ph:terminal" />
          {{
            showUpdateInstructions
              ? t('admin.system.hideInstructions')
              : t('admin.system.showInstructions')
          }}
        </button>
      </div>
    </div>

  </div>
</template>

<script setup lang="ts">
import type { MissedRelease } from '~~/shared/utils/releases';
import type { DescriptionPolicy } from '~~/shared/utils/descriptionPolicy';
import { type WebUpdateStatus, isUpdateInProgress } from '~~/shared/utils/webUpdate';

const { t, locale } = useI18n();

// Shared with the security update banner (app/composables/useReleaseStatus.ts)
const { status: versionInfo, check } = useReleaseStatus();
const checkingUpdates = ref(false);
const showUpdateInstructions = ref(false);
const updateDirectory = ref('');
const updateScript = ref('');
const copied = ref(false);

// Shown on demand, and right away when a new version is out
const instructionsVisible = computed(
  () => showUpdateInstructions.value || !!versionInfo.value?.updateAvailable
);

// The notes are shown as soon as an update is known, without a click
watch(
  () => versionInfo.value?.updateAvailable,
  (available) => {
    if (available) void loadMissedReleases();
  },
  { immediate: true }
);

const missed = ref<MissedRelease[]>([]);
const releasesLoading = ref(false);
const actionVersions = computed(() =>
  (versionInfo.value?.actionReleases ?? []).map((release) => release.version).join(', ')
);

async function loadMissedReleases() {
  releasesLoading.value = true;
  try {
    const data = await $fetch<{ releases: MissedRelease[] }>('/api/admin/system/releases');
    missed.value = data.releases;
  } catch (error) {
    console.error('Failed to fetch release notes:', error);
  } finally {
    releasesLoading.value = false;
  }
}

// Release notes come from the project's GitHub: links stay clickable, images
// from other sites are not loaded (they would learn the admin's address)
const RELEASE_NOTES_POLICY: DescriptionPolicy = {
  externalLinkMode: 'direct',
  blockExternalImages: true,
  trustedHosts: ['github.com'],
};
const renderNotes = (notes: string) => renderMarkdown(notes, RELEASE_NOTES_POLICY);

// The refresh button: ask GitHub again instead of the cached answer
async function checkUpdates() {
  checkingUpdates.value = true;
  try {
    await check();
  } finally {
    checkingUpdates.value = false;
  }
}

interface UpdateInfo {
  directory: string;
  commands: string[];
  web: WebUpdateStatus;
}

// Update from this page. An agent on the server does the work (opt-in at
// install, scripts/update-agent.sh): the app only asks, then this page
// follows `web` until the site is back on the new version.
const web = ref<WebUpdateStatus | null>(null);
const LOG_COMMAND = 'journalctl -u trackarr-update';
const SERVICE_COMMAND = 'systemctl status trackarr-update.path';
const ROLLBACK_COMMAND = 'sudo ./scripts/rollback.sh --list';
const POLL_MS = 5000;
/** The restart itself takes a minute or two: past this, something is wrong */
const STILL_DOWN_MS = 10 * 60 * 1000;

// This page saw the update start or run: it reloads once it is done
const following = ref(false);
// The site does not answer: it is restarting
const unreachableSince = ref(0);
const lastTryAt = ref(0);
let pollTimer: ReturnType<typeof setTimeout> | undefined;
// False once the admin left this page: a request still on its way must not
// start the polling again, or reload the page they went to
let mounted = true;

function applyUpdateInfo(data: UpdateInfo) {
  updateDirectory.value = data.directory;
  // A failed checkout or pull must not rebuild the previous version.
  updateScript.value = data.commands.join(' &&\n');
  web.value = data.web;
}

async function loadUpdateInfo() {
  try {
    const info = await $fetch<UpdateInfo>('/api/admin/system/update');
    if (!mounted) return;
    applyUpdateInfo(info);
    unreachableSince.value = 0;
  } catch (error) {
    if (!mounted) return;
    lastTryAt.value = Date.now();
    if (following.value) unreachableSince.value ||= lastTryAt.value;
    else console.error('Failed to fetch update information:', error);
  }
  followUpdate();
}

function followUpdate() {
  clearTimeout(pollTimer);
  if (!mounted) return;
  const state = web.value?.state;
  if ((state && isUpdateInProgress(state)) || unreachableSince.value) {
    following.value = true;
    pollTimer = setTimeout(loadUpdateInfo, POLL_MS);
  } else if (following.value) {
    following.value = false;
    // The pages of the new version, not the ones loaded before the update
    if (state === 'done') window.location.reload();
  }
}

onMounted(loadUpdateInfo);
onBeforeUnmount(() => {
  mounted = false;
  clearTimeout(pollTimer);
});

const webBusy = computed(
  () => (!!web.value && isUpdateInProgress(web.value.state)) || unreachableSince.value > 0
);
// Hidden when there is no agent, and when there is nothing to do or to tell
const webVisible = computed(() => {
  const state = web.value?.state;
  if (!state || state === 'unavailable') return false;
  return webBusy.value || state !== 'idle' || !!versionInfo.value?.updateAvailable;
});

// "rolling-back" -> "rollingBack": the keys of the translations
const camel = (code: string) => code.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());

const progressText = computed(() => {
  if (unreachableSince.value) {
    return lastTryAt.value - unreachableSince.value > STILL_DOWN_MS
      ? t('updates.web.stillDown', { command: LOG_COMMAND })
      : t('updates.web.reconnecting');
  }
  const status = web.value;
  if (!status?.step) return t('updates.web.requested');
  return t(`updates.web.step.${camel(status.step)}`, { version: status.from ?? '' });
});

const failureText = computed(() => {
  const status = web.value;
  if (!status?.failure) return '';
  return t(`updates.web.failure.${camel(status.failure)}`, {
    version: status.from ?? '',
    command: ROLLBACK_COMMAND,
  });
});

// Asked before the update starts: the password, and the authenticator code
// when the account has two-factor on
const { user } = useUserSession();
const confirming = ref(false);
const password = ref('');
const code = ref('');
const needsCode = ref(false);
const starting = ref(false);
const startError = ref('');

async function openConfirm() {
  startError.value = '';
  confirming.value = true;
  try {
    const status = await $fetch<{ enabled: boolean }>('/api/auth/2fa/status');
    needsCode.value = status.enabled;
  } catch {
    // The server asks for the code anyway when it is needed
  }
}

function closeConfirm() {
  confirming.value = false;
  password.value = '';
  code.value = '';
  startError.value = '';
}

async function startUpdate() {
  const version = versionInfo.value?.latestRelease?.version;
  if (!version || starting.value) return;
  starting.value = true;
  startError.value = '';
  try {
    // The password is proven like at sign-in: it never leaves the browser
    const challenge = await $fetch<{ salt: string; challenge: string }>('/api/auth/challenge', {
      query: { username: user.value?.username ?? '' },
    });
    const verifier = await deriveLoginVerifier(password.value, challenge.salt);
    const data = await $fetch<{ web: WebUpdateStatus }>('/api/admin/system/update', {
      method: 'POST',
      body: {
        version,
        challenge: challenge.challenge,
        verifier,
        ...(needsCode.value && { code: code.value.trim() }),
      },
    });
    web.value = data.web;
    closeConfirm();
    following.value = true;
    followUpdate();
  } catch (error) {
    const failure = error as {
      statusCode?: number;
      data?: { message?: string; data?: { password?: string; code?: string } };
    };
    const details = failure.data?.data;
    if (details?.password === 'invalid') {
      startError.value = t('updates.web.wrongPassword');
    } else if (details?.code === 'two-factor-required') {
      needsCode.value = true;
      startError.value = t('updates.web.codeRequired');
    } else if (failure.statusCode === 400 && needsCode.value) {
      startError.value = t('updates.web.wrongCode');
    } else {
      startError.value = failure.data?.message || t('updates.web.requestFailed');
      // No answer at all: the request may have been written before the
      // connection dropped. If the agent took it, follow it.
      if (!failure.statusCode) {
        await loadUpdateInfo();
        if (webBusy.value) closeConfirm();
      }
    }
    // A password proof and a code are good for one try
    code.value = '';
  } finally {
    starting.value = false;
  }
}

function toggleUpdateInstructions() {
  showUpdateInstructions.value = !showUpdateInstructions.value;
  // Not loaded yet (the first try failed): tried again when they are opened
  if (showUpdateInstructions.value && !updateScript.value) void loadUpdateInfo();
}

async function copyCommand(command: string) {
  await navigator.clipboard.writeText(command);
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}

function formatDate(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleDateString(locale.value, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
</script>

<style scoped>
/* Release notes (Markdown from GitHub), compact */
.release-notes :deep(h1),
.release-notes :deep(h2),
.release-notes :deep(h3),
.release-notes :deep(h4) {
  color: rgb(var(--ink));
  font-weight: 600;
  margin: 0.75rem 0 0.25rem;
}
.release-notes :deep(h1),
.release-notes :deep(h2) {
  font-size: 0.875rem;
}
.release-notes :deep(:first-child) {
  margin-top: 0;
}
.release-notes :deep(p),
.release-notes :deep(ul),
.release-notes :deep(ol),
.release-notes :deep(pre),
.release-notes :deep(blockquote) {
  margin-bottom: 0.5rem;
}
.release-notes :deep(:last-child) {
  margin-bottom: 0;
}
.release-notes :deep(ul),
.release-notes :deep(ol) {
  padding-inline-start: 1.25rem;
  list-style: revert;
}
.release-notes :deep(a[href]) {
  color: rgb(var(--ink));
  text-decoration: underline;
  text-underline-offset: 2px;
}
.release-notes :deep(code) {
  font-family: 'IBM Plex Mono', monospace;
  font-size: 0.9em;
  color: rgb(var(--ink));
}
.release-notes :deep(pre) {
  overflow-x: auto;
  padding: 0.5rem 0.75rem;
  border: 1px solid rgb(var(--line));
  border-radius: 4px;
}
.release-notes :deep(blockquote) {
  border-inline-start: 2px solid rgb(var(--line-strong));
  padding-inline-start: 0.75rem;
}
</style>
