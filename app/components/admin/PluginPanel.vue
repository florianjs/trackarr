<template>
  <section class="card" :data-plugin="id">
    <AdminPluginHeader :id="id" :enabled="!!state?.enabled" :configured="!!state" :busy="saving || open" @toggle="toggle">
      <NuxtLink v-if="id === 'guides'" class="text-sm text-free hover:underline" to="/rescue">{{ t('plugins.rescue') }} ↗</NuxtLink>
      <button type="button" class="btn btn-secondary" :disabled="saving" :aria-expanded="open" @click="edit">
        {{ t(open ? 'common.cancel' : state ? 'common.edit' : 'plugins.setup') }}
      </button>
    </AdminPluginHeader>
    <LazyAdminGuideEditor v-if="open && id === 'guides'" :initial="state?.config.id === 'guides' ? state.config : undefined"
      :saving="saving" @submit-guide="save({ action: 'configure', revision: editingRevision, config: $event })" />
    <LazyAdminSponsorEditor v-else-if="open && id === 'sponsor'" :initial="state?.config.id === 'sponsor' ? state.config : undefined"
      :saving="saving" :revision="editingRevision" @submit-sponsor="saveSponsor" />
    <form v-else-if="open" class="border-t border-border p-5 grid gap-6 lg:grid-cols-2" @submit.prevent="configure">
      <fieldset class="space-y-4 min-w-0" :disabled="saving">
        <label class="grid gap-1 text-sm">{{ t(id === 'polls' ? 'plugins.question' : 'plugins.title') }}
          <input v-model="title" required maxlength="160" class="input block w-full mt-2" />
        </label>
        <template v-if="id === 'polls'">
          <div v-for="(_,i) in choices" :key="i" class="flex items-end gap-2">
            <label class="flex-1 text-sm">{{ t('plugins.answer') }} {{ i+1 }}
              <input v-model="choices[i]" required maxlength="80" class="input block w-full mt-1" />
            </label>
            <button type="button" v-if="choices.length > 2" class="btn btn-ghost" :aria-label="t('common.remove')+' '+(i+1)" @click="choices.splice(i,1)"><Icon name="ph:x" /></button>
          </div>
          <button type="button" class="btn btn-secondary" v-if="choices.length < 8" @click="choices.push('')"><Icon name="ph:plus" />{{ t('plugins.answer') }}</button>
          <label v-if="state" class="flex items-start gap-2 text-sm text-warning">
            <input v-model="replacePoll" required type="checkbox" class="mt-1">{{ t('plugins.replace') }}
          </label>
        </template>
        <template v-else>
          <label class="grid gap-1 text-sm">{{ t('plugins.date') }}
            <input v-model="date" required type="datetime-local" class="input block w-full mt-2" />
          </label>
          <template v-if="id === 'launch'">
            <LaunchPicker v-model:color="color" v-model:color-end="colorEnd" v-model:glass="glass"
              v-model:design="design" v-model:focus="focus" v-model:file="file" v-model:stored="media" @preview="local = $event" />
            <label class="flex items-start gap-2 text-sm"><input v-model="reservations" type="checkbox" class="mt-1">{{ t('plugins.allow') }}</label>
            <p class="text-text-secondary text-sm">{{ t('plugins.policy') }}</p>
            <NuxtLink v-if="reservations && !registrationAllowed" to="/admin/settings?section=registration" class="block text-sm text-warning underline">
              {{ t('auth.login.registrationsClosed') }}
            </NuxtLink>
          </template>
        </template>
        <button type="submit" class="btn btn-primary">{{ t(saving ? 'common.saving' : 'common.save') }}</button>
      </fieldset>
      <div class="preview min-w-0">
        <p class="text-sm mb-3 text-text-secondary">{{ t('plugins.preview') }}</p>
        <PluginPoll v-if="draft?.id === 'polls'" :config="draft" preview />
        <PluginCountdown v-else-if="draft?.id === 'countdown'" :config="draft" />
        <LaunchPoster v-else-if="id === 'launch'" :launch="launchPreview" preview :local="local" :site="site?.siteName || 'Trackarr'">
          <span v-if="reservations && registrationAllowed" class="reserve">{{ t('plugins.reserve') }}</span>
          <span class="enter">{{ t('auth.login.signIn') }}</span>
        </LaunchPoster>
        <p v-else class="text-text-muted text-sm">{{ t('plugins.complete') }}</p>
      </div>
    </form>
    <p v-if="failed" class="px-5 pb-4 text-error text-sm" role="alert">
      {{ t(failed) }} <button v-if="failed !== 'plugins.complete'" class="underline" @click="reload">{{ t('common.refresh') }}</button>
    </p>
    <p v-else-if="saved" class="px-5 pb-4 text-sm text-seed" role="status">{{ t('common.saved') }}</p>
  </section>
</template>

<script setup lang="ts">
import type { Sponsor } from '~~/shared/utils/sponsor';
import { LAUNCH_COLORS, pluginConfig, type Launch, type StoredPluginId, type PluginChange, type PluginState } from '~~/shared/utils/sitePlugins';

const props = defineProps<{ id: StoredPluginId; state?: PluginState }>();
const emit = defineEmits<{ changed: [state: PluginState]; reload: [] }>();
const { t, locale } = useI18n();
const { read, describe } = usePluginImpact();
const { data: site } = await useSharedFetch<{ siteName: string }>('/api/branding');
const { data: registration } = props.id === 'launch'
  ? await useFetch('/api/auth/status') : { data: ref(null) };
const registrationAllowed = computed(() => registration.value?.registrationOpen || registration.value?.inviteEnabled);
const open = ref(false);
const saving = ref(false);
const saved = ref(false);
const failed = ref('');
const title = ref('');
const choices = ref<string[]>([]);
const date = ref('');
const design = ref<Launch['design']>('beacon');
const reservations = ref(false);
const media = ref<string>();
const file = ref<File>();
const focus = ref(50);
const color = ref<string>(LAUNCH_COLORS[0]);
const colorEnd = ref<string>(LAUNCH_COLORS[1]);
const glass = ref(false);
const local = ref<{ url: string; video: boolean }>();
const replacePoll = ref(false);
const editingRevision = ref(0);
// The date field stops at the minute. Until it is edited, keep the stored time.
const loaded = ref({ field: '', endsAt: '' });
const endsAt = computed(() => {
  if (loaded.value.endsAt && date.value === loaded.value.field) return loaded.value.endsAt;
  const time = new Date(date.value);
  return Number.isFinite(time.getTime()) ? time.toISOString() : '';
});
const launchPreview = computed<Launch>(() => ({
  id: 'launch', title: title.value.trim() || t('plugins.launch'), design: design.value, reservations: reservations.value,
  media: media.value, focus: file.value || media.value ? focus.value : undefined,
  color: ['solid', 'gradient'].includes(design.value) ? color.value : undefined,
  colorEnd: design.value === 'gradient' ? colorEnd.value : undefined, glass: glass.value || undefined,
  endsAt: endsAt.value || new Date(0).toISOString(),
}));
const draft = computed(() => {
  const config = props.id === 'polls' ? { id: props.id, question: title.value, choices: choices.value }
    : props.id === 'launch' ? { ...launchPreview.value, title: title.value, endsAt: endsAt.value }
      : { id: props.id, title: title.value, endsAt: endsAt.value };
  return pluginConfig.safeParse(config).data;
});
function edit() {
  open.value = !open.value;
  saved.value = false;
  failed.value = '';
  file.value = undefined;
  local.value = undefined;
  if (!open.value) return;
  const config = props.state?.config;
  editingRevision.value = props.state?.revision ?? 0;
  replacePoll.value = false;
  if (props.id === 'sponsor' || config?.id === 'sponsor' || props.id === 'guides' || config?.id === 'guides') return;
  title.value = config?.id === 'polls' ? config.question : config?.title ?? '';
  choices.value = config?.id === 'polls' ? [...config.choices] : ['', ''];
  const time = new Date(config && config.id !== 'polls' ? config.endsAt : Date.now() + 7 * 86400000);
  date.value = new Date(time.getTime() - time.getTimezoneOffset() * 60000).toISOString().slice(0,16);
  loaded.value = { field: date.value, endsAt: config && config.id !== 'polls' ? config.endsAt : '' };
  if (config?.id === 'launch') {
    color.value = config.color ?? LAUNCH_COLORS[0];
    colorEnd.value = config.colorEnd ?? LAUNCH_COLORS[1];
    glass.value = !!config.glass;
    media.value = config.media;
    focus.value = config.focus ?? 50;
    design.value = config.design;
    reservations.value = config.reservations;
  }
}
function reload() {
  open.value = false;
  failed.value = '';
  emit('reload');
}
function saveSponsor(config: Sponsor, media?: File) {
  file.value = media;
  void save({ action: 'configure', revision: editingRevision.value, config });
}
async function configure() {
  const config = draft.value;
  if (!config || ('endsAt' in config && Date.parse(config.endsAt) <= Date.now())) {
    failed.value = 'plugins.complete';
    return;
  }
  const current = props.state?.config;
  if (config.id === 'launch' && props.state?.enabled && current?.id === 'launch'
    && Date.parse(current.endsAt) !== Date.parse(config.endsAt)) {
    saving.value = true;
    const impact = await read('launch');
    saving.value = false;
    const known = impact ? t('plugins.pending', { count: impact.pending ?? 0 }) : t('plugins.impactUnknown');
    const opens = new Intl.DateTimeFormat(locale.value, { dateStyle: 'long', timeStyle: 'short' }).format(new Date(config.endsAt));
    // Asked even at zero: an account can still be reserved before the save.
    if (!window.confirm(t('plugins.moveDate', { date: opens }) + '\n\n' + known)) return;
  }
  void save({ action: 'configure', revision: editingRevision.value, config, replacePoll: replacePoll.value });
}
async function toggle(enabled: boolean) {
  if (!props.state || open.value || saving.value) return;
  const { revision } = props.state;
  if (!enabled) {
    saving.value = true;
    const question = await describe(props.id, t(props.id === 'launch' ? 'plugins.openNow' : 'plugins.hide'));
    saving.value = false;
    if (!window.confirm(question)) return;
  }
  if (enabled && 'endsAt' in props.state.config && Date.parse(props.state.config.endsAt) <= Date.now()) {
    failed.value = 'plugins.complete';
    return;
  }
  void save({ action: 'toggle', id: props.id, revision, enabled });
}
async function save(body: PluginChange) {
  if (saving.value) return;
  saving.value = true;
  saved.value = false;
  failed.value = '';
  try {
    let payload: PluginChange | FormData = body;
    if (file.value && body.action === 'configure' && (body.config.id === 'launch' || body.config.id === 'sponsor')) {
      payload = new FormData();
      payload.set('change', JSON.stringify(body));
      payload.set('media', file.value);
    }
    const next = await $fetch<PluginState>('/api/admin/plugins', { method: 'PUT', body: payload });
    file.value = undefined;
    local.value = undefined;
    emit('changed', next);
    open.value = false;
    saved.value = true;
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    failed.value = status === 409 ? 'plugins.conflict' : file.value && (status === 400 || status === 413) ? (props.id === 'sponsor' ? 'plugins.badSponsor' : 'plugins.badMedia') : 'plugins.failed';
  } finally { saving.value = false; }
}
</script>

<style scoped>
.preview { background:rgb(var(--raised)); border-radius:12px; padding:16px; align-self:start }
</style>
