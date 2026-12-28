<template>
  <div class="api">
    <nav class="tabs" :aria-label="t('mcp.api.title')">
      <NuxtLink
        v-for="tab in apiRestAdminTabs"
        :key="tab.id"
        :to="{ path: '/admin/integrations', query: { section: 'api', tab: tab.id } }"
        :aria-current="selected === tab.id ? 'page' : undefined"
      >
        <Icon :name="tab.icon" />{{ t(tab.label) }}
      </NuxtLink>
    </nav>

    <p v-if="error" role="alert" class="mb-4 flex flex-wrap items-center gap-3 text-sm text-error">
      {{ t('mcp.api.unavailable') }}
      <button type="button" class="btn btn-secondary" @click="reload">{{ t('common.refresh') }}</button>
    </p>

    <template v-if="selected === 'config' && settings">
      <section class="card overflow-hidden" aria-labelledby="api-status">
        <div class="status" :class="{ live: configuration.apiEnabled }">
          <span class="emblem"><Icon name="ph:brackets-curly" /></span>
          <div class="min-w-0 flex-1">
            <h3 id="api-status" class="panel-title">{{ t(!settings.configured ? 'mcp.api.state.setup' : configuration.apiEnabled ? 'mcp.api.state.on' : 'mcp.api.state.off') }}</h3>
            <p class="mt-1 max-w-prose text-sm text-text-secondary">{{ t(!settings.configured ? 'mcp.api.needsConfiguration' : 'mcp.api.description') }}</p>
          </div>
          <ToggleSwitch v-if="settings.configured || configuration.apiEnabled" :model-value="configuration.apiEnabled" :aria-label="t('mcp.api.status.label')" :disabled="saving" @update:model-value="toggleApi" />
        </div>

        <dl v-if="settings.configured" class="facts">
          <div>
            <dt>{{ t('mcp.api.endpoint') }}</dt>
            <dd class="flex items-center gap-2">
              <code dir="ltr" class="min-w-0 break-all">{{ settings.restEndpoint }}</code>
              <button type="button" class="tap btn-ghost rounded p-1.5" :aria-label="t(copied === 'endpoint' ? 'integrations.copied' : 'integrations.copy')" @click="copy('endpoint', settings.restEndpoint ?? '')">
                <Icon :name="copied === 'endpoint' ? 'ph:check' : 'ph:copy'" class="block" />
              </button>
            </dd>
          </div>
          <div>
            <dt>{{ t('mcp.api.clients') }}</dt>
            <dd v-if="settings.clients.length" class="flex flex-wrap gap-x-4 gap-y-2">
              <span v-for="client in settings.clients" :key="client.id" class="inline-flex items-center gap-2 text-sm"><McpAppMark :name="client.name" class="!size-6 !rounded-md !text-xs" />{{ client.name }}</span>
            </dd>
            <dd v-else class="text-sm text-warning">{{ t('mcp.api.noClients') }}</dd>
          </div>
          <div>
            <dt>{{ t('mcp.api.help') }}</dt>
            <dd class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <a :href="REST_API_DOCS" class="underline underline-offset-2">{{ t('mcp.docs.api') }}</a>
              <a :href="REST_AUTH_DOCS" class="underline underline-offset-2">{{ t('mcp.docs.clients') }}</a>
            </dd>
          </div>
        </dl>

        <ol v-else class="setup">
          <li>
            <p>{{ t('mcp.api.setup.env') }}</p>
            <div class="relative mt-3">
              <pre dir="ltr">{{ setup }}</pre>
              <button type="button" class="btn btn-secondary mt-2" @click="copy('setup', setup)">
                <Icon :name="copied === 'setup' ? 'ph:check' : 'ph:copy'" />{{ t(copied === 'setup' ? 'integrations.copied' : 'integrations.copy') }}
              </button>
            </div>
          </li>
          <li><p>{{ t('mcp.api.setup.key') }}</p><pre dir="ltr" class="mt-3">openssl rand -hex 32</pre></li>
          <li>
            <p>{{ t('mcp.api.setup.restart') }}</p>
            <a :href="REST_AUTH_DOCS" class="mt-2 inline-block text-sm underline underline-offset-2">{{ t('mcp.docs.clients') }}</a>
          </li>
        </ol>
      </section>

      <section class="card" aria-labelledby="api-legacy-import">
        <div class="card-body">
          <div class="flex items-center justify-between gap-6">
            <div>
              <h3 id="api-legacy-import" class="panel-title">{{ t('mcp.api.legacyImport.label') }}</h3>
              <p class="mt-1 max-w-prose text-sm text-text-secondary">{{ t('mcp.api.legacyImport.description') }}</p>
            </div>
            <ToggleSwitch v-model="configuration.legacyImportEnabled" :aria-label="t('mcp.api.legacyImport.label')" :disabled="saving" />
          </div>
        </div>
      </section>

      <template v-if="settings.configured">
        <AdminMcpActivity panel="config" />

        <section class="card" aria-labelledby="api-access">
          <div class="card-body space-y-8">
            <fieldset :disabled="saving">
              <legend id="api-access" class="panel-title">{{ t('mcp.api.audience.label') }}</legend>
              <div class="mt-3 grid gap-3 sm:grid-cols-2">
                <label v-for="option in audiences" :key="option.id" class="choice">
                  <input v-model="configuration.audience" type="radio" name="api-audience" :value="option.id" class="sr-only" />
                  <Icon :name="option.icon" class="text-2xl" aria-hidden="true" />
                  <span class="min-w-0">
                    <span class="block text-sm font-semibold">{{ t(`mcp.api.audience.${option.id}`) }}</span>
                    <span class="mt-0.5 block text-xs leading-relaxed text-text-secondary">{{ t(`mcp.api.audience.${option.id}Hint`) }}</span>
                  </span>
                </label>
              </div>
            </fieldset>
            <div>
              <h3 id="api-scopes" class="panel-title">{{ t('mcp.api.capabilities.label') }}</h3>
              <p class="mb-3 mt-1 text-sm text-text-secondary">{{ t('mcp.api.capabilities.description') }}</p>
              <McpScopePicker v-model="configuration.scopes" role="group" aria-labelledby="api-scopes" :available="MCP_SCOPES" :disabled="saving" />
              <p v-if="configuration.apiEnabled && !configuration.scopes.length" role="alert" class="mt-2 text-sm text-error">{{ t('mcp.api.capabilities.required') }}</p>
            </div>
            <div class="flex items-center justify-between gap-6">
              <div>
                <h3 class="panel-title">{{ t('mcp.api.logging') }}</h3>
                <p class="mt-1 max-w-prose text-sm text-text-secondary">{{ t('mcp.api.loggingDescription') }}</p>
              </div>
              <ToggleSwitch v-model="configuration.enableLogging" :aria-label="t('mcp.api.logging')" :disabled="saving" />
            </div>
          </div>
        </section>
      </template>
    </template>

    <AdminApiRateLimits v-else-if="selected === 'limits' && settings" v-model="quota" :disabled="saving" />
    <AdminMcpActivity v-else-if="selected === 'accounts' || selected === 'logs'" :key="selected" :panel="selected" :clients="settings?.clients" />

    <div v-if="dirty || message" class="savebar" :class="{ floating: dirty }">
      <p :role="message && !message.ok ? 'alert' : 'status'" class="min-w-0 flex-1 text-sm" :class="message ? message.ok ? 'text-success' : 'text-error' : 'font-medium'">
        {{ message ? message.text : t('appearance.unsaved') }}
      </p>
      <button v-if="stale" type="button" class="btn btn-secondary" @click="reload">{{ t('common.refresh') }}</button>
      <template v-else-if="dirty">
        <button type="button" class="btn btn-secondary" :disabled="saving" @click="discard">{{ t('appearance.discard') }}</button>
        <button type="button" class="btn btn-primary" :disabled="saving || !valid" @click="save(selected === 'limits' ? 'limits' : 'config')">
          <Icon v-if="saving" name="ph:circle-notch" class="animate-spin" />{{ saving ? t('common.saving') : t('common.saveChanges') }}
        </button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { REST_API_DOCS, REST_AUTH_DOCS } from '~~/shared/utils/integrationDocs';
import { MCP_SCOPES, type McpSettingsView } from '~~/shared/utils/mcp';
import { apiRestAdminTabs } from '~/composables/useAdminNavigation';
import { useNotificationStore } from '~/stores/notifications';
import { validRateLimit, type ApiRateLimitDraft } from '~/utils/apiRateLimit';

type Settings = McpSettingsView['settings'];

const { t } = useI18n();
const route = useRoute();
const notifications = useNotificationStore();
const selected = computed(() => apiRestAdminTabs.find(tab => tab.id === route.query.tab)?.id ?? 'config');
const { data: settings, error, refresh } = await useFetch<McpSettingsView>('/api/admin/mcp');
const copyConfiguration = (value: Settings) => ({
  apiEnabled: value.apiEnabled,
  legacyImportEnabled: value.legacyImportEnabled,
  audience: value.audience,
  scopes: [...value.scopes],
  enableLogging: value.enableLogging,
});
const copyQuota = (value: Settings): ApiRateLimitDraft => ({
  windowSeconds: value.windowSeconds,
  limits: { requests: value.requestLimit, writes: value.writeLimit },
});
const configuration = ref(copyConfiguration({
  apiEnabled: false, legacyImportEnabled: true, audience: 'off', scopes: [], requestLimit: 60, writeLimit: 20, windowSeconds: 60, enableLogging: false,
}));
const quota = ref<ApiRateLimitDraft>({ windowSeconds: 60, limits: { requests: 60, writes: 20 } });
const saving = ref(false);
const stale = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);
let savedPanel: 'config' | 'limits' | null = null;

watch(settings, current => {
  if (savedPanel) {
    savedPanel = null;
    return;
  }
  if (!current || saving.value) return;
  configuration.value = copyConfiguration(current.settings);
  quota.value = copyQuota(current.settings);
}, { immediate: true, flush: 'sync' });
watch(selected, () => { if (!stale.value) message.value = null; });

const audiences = [
  { id: 'staff', icon: 'ph:shield-star' },
  { id: 'members', icon: 'ph:users-three' },
] as const;
const configurationValid = computed(() => !configuration.value.apiEnabled ||
  (configuration.value.audience !== 'off' && configuration.value.scopes.length > 0));
const configurationChanged = computed(() => !!settings.value && JSON.stringify(configuration.value) !== JSON.stringify(copyConfiguration(settings.value.settings)));
const quotaChanged = computed(() => !!settings.value && JSON.stringify(quota.value) !== JSON.stringify(copyQuota(settings.value.settings)));

async function save(panel: 'config' | 'limits') {
  if (!settings.value || saving.value || stale.value) return;
  const { settings: saved, revision } = settings.value;
  const next: Settings = panel === 'config'
    ? { ...saved, ...configuration.value }
    : { ...saved, requestLimit: quota.value.limits.requests, writeLimit: quota.value.limits.writes, windowSeconds: quota.value.windowSeconds };
  saving.value = true;
  message.value = null;
  try {
    const updated = await $fetch<McpSettingsView>('/api/admin/mcp', { method: 'PUT', body: { settings: next, revision } });
    savedPanel = panel;
    settings.value = updated;
    if (panel === 'config') configuration.value = copyConfiguration(updated.settings);
    else quota.value = copyQuota(updated.settings);
    message.value = { ok: true, text: t('mcp.api.saved') };
  } catch (failure) {
    stale.value = (failure as { statusCode?: number }).statusCode === 409;
    message.value = { ok: false, text: t(stale.value ? 'mcp.api.conflict' : 'mcp.api.saveFailed') };
  } finally {
    saving.value = false;
  }
}

/** Staff first: opening the API to every member stays a deliberate choice. */
function toggleApi(enabled: boolean) {
  configuration.value.apiEnabled = enabled;
  if (enabled && configuration.value.audience === 'off') configuration.value.audience = 'staff';
}

const dirty = computed(() => selected.value === 'config' ? configurationChanged.value : selected.value === 'limits' && quotaChanged.value);
const valid = computed(() => selected.value === 'config' ? configurationValid.value : validRateLimit(quota.value));
function discard() {
  if (!settings.value) return;
  if (selected.value === 'config') configuration.value = copyConfiguration(settings.value.settings);
  else quota.value = copyQuota(settings.value.settings);
  message.value = null;
}

const copied = ref<'endpoint' | 'setup' | null>(null);
let copyTimer: ReturnType<typeof setTimeout>;
onBeforeUnmount(() => clearTimeout(copyTimer));
async function copy(id: 'endpoint' | 'setup', value: string) {
  try {
    await navigator.clipboard.writeText(value);
    copied.value = id;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copied.value = null; }, 2000);
  } catch {
    notifications.error(t('integrations.copyFailed'));
  }
}
const setup = `MCP_ORIGIN=${useRequestURL().origin}
MCP_OAUTH_COOKIE_KEY=
MCP_OAUTH_CLIENTS='[{"id":"my-tool","name":"My tool","redirectUris":["http://127.0.0.1:44997/callback"]}]'`;

async function reload() {
  await refresh();
  if (settings.value && !error.value) {
    configuration.value = copyConfiguration(settings.value.settings);
    quota.value = copyQuota(settings.value.settings);
    stale.value = false;
    message.value = null;
  }
}
</script>

<style scoped>
.api { display:grid; gap:20px; max-width:1080px }
/* A quieter level than the section tabs right above */
.tabs { display:flex; gap:22px; overflow-x:auto; border-bottom:1px solid rgb(var(--line)); margin-top:-8px }
.tabs a { display:flex; align-items:center; gap:7px; padding:10px 0 11px; white-space:nowrap; font-size:14px; color:rgb(var(--ink-2)); }
.tabs a:hover { color:rgb(var(--ink)) }
.tabs a[aria-current] { color:rgb(var(--ink)); font-weight:600; box-shadow:inset 0 -2px var(--site-tone) }
.status { display:flex; align-items:center; gap:18px; padding:24px var(--inset) }
.emblem { display:grid; place-items:center; flex:none; width:52px; height:52px; border-radius:14px; font-size:26px; color:rgb(var(--ink-3)); background:rgb(var(--ink)/.06); transition:color .2s ease,background-color .2s ease }
.live .emblem { color:rgb(var(--surface)); background:var(--site-tone) }
.facts { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr)); gap:18px 32px; padding:18px var(--inset) 20px; border-top:1px solid rgb(var(--line)); background:rgb(var(--ink)/.02) }
dt { margin-bottom:6px; font-size:12px; color:rgb(var(--ink-2)) }
code,pre { font:13px/1.6 var(--font-mono) }
.setup { counter-reset:step; display:grid; gap:24px; padding:24px var(--inset); border-top:1px solid rgb(var(--line)) }
.setup > li { counter-increment:step; position:relative; padding-inline-start:42px; font-size:14px; line-height:1.6 }
.setup > li::before { content:counter(step); position:absolute; inset-inline-start:0; top:-2px; display:grid; place-items:center; width:27px; height:27px; border-radius:50%; font-size:13px; font-weight:600; color:var(--site-tone); background:var(--wash) }
pre { padding:13px 15px; overflow-x:auto; border:1px solid rgb(var(--line)); border-radius:9px; background:rgb(var(--bg)) }
/* Same look as the permission switches below */
.api :deep([role=switch][aria-checked=true]) { background:var(--site-tone) }
.api :deep([role=switch][aria-checked=true] > span) { background:rgb(var(--surface)) }
.choice { display:flex; gap:14px; padding:16px; cursor:pointer; border:1px solid rgb(var(--line)); border-radius:var(--room-radius); color:rgb(var(--ink)) }
.choice .iconify { flex:none; color:rgb(var(--ink-3)) }
.choice:hover { border-color:rgb(var(--line-strong)) }
.choice:has(:checked) { border-color:var(--site-tone); box-shadow:inset 0 0 0 1px var(--site-tone); background:var(--wash) }
.choice:has(:checked) .iconify { color:var(--site-tone) }
.choice:has(:focus-visible) { outline:2px solid var(--site-tone); outline-offset:3px }
.savebar { display:flex; flex-wrap:wrap; align-items:center; gap:10px; min-height:36px }
.savebar.floating { position:sticky; bottom:16px; z-index:10; padding:12px 14px 12px 20px; border:1px solid rgb(var(--line-strong)); border-radius:var(--room-radius); background:rgb(var(--surface)); box-shadow:0 10px 30px rgb(0 0 0/.14) }
@media (max-width:640px) {
  .tabs { gap:18px }
  .tabs .iconify { display:none }
  .status { flex-wrap:wrap; gap:14px }
  .status .emblem { width:42px; height:42px; font-size:21px }
  .savebar.floating .btn { flex:1; justify-content:center }
  .savebar.floating p { flex-basis:100% }
}
</style>
