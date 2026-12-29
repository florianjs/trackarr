<template>
  <div class="studio">
    <nav>
      <button v-for="tab in ['quests', 'rules']" :key="tab" class="tab" :aria-pressed="page === tab" @click="page = tab">
        <Icon :name="tab === 'quests' ? 'ph:flag-checkered' : 'ph:fire'" />
        {{ tab === 'quests' ? t('quests.nav.label') : t('quests.builder.rules') }}
      </button>
      <NuxtLink class="visit" to="/trophies">{{ t('quests.builder.view') }} <Icon name="ph:arrow-up-right" /></NuxtLink>
    </nav>
    <p v-if="unavailable" role="alert">
      {{ t('quests.loadFailed') }} <button class="btn btn-secondary" @click="reload">{{ t('common.refresh') }}</button>
    </p>
    <template v-if="settings && quests && trophies && bonus">
      <p v-if="branding?.trophiesEnabled === false" class="notice">
        <NuxtLink to="/admin/trophies">{{ t('admin.layout.globalTrophies') }} ↗</NuxtLink> · {{ t('admin.layout.trophyHint') }}
      </p>
      <p v-if="error" role="alert" class="notice">{{ error }} <button class="btn btn-ghost" @click="error = ''">{{ t('common.close') }}</button></p>
      <div v-if="requested" class="notice">
        <img :src="requested.art" alt="" class="rounded-full" width="38" height="38" />
        <strong>{{ t('quests.builder.prize') }} · {{ requested.label }}</strong>
        {{ t('quests.builder.attach') }}
      </div>
      <div v-show="page === 'quests'">
        <button v-if="settings.mode === 'off' || onlyTrophies" class="notice mb-4" @click="page = 'rules'">
          <Icon name="ph:info" /> {{ t(settings.mode === 'off' ? 'quests.builder.off' : 'quests.builder.only') }} →
        </button>
        <div class="workspace">
          <AdminQuestComposer ref="composer" :rows="quests" :rules="settings" :prizes="prizes" :busy="busy" :only-trophies="onlyTrophies"
            @save="save" @refresh="refreshPrizes" />
          <div class="catalogue">
            <section v-for="group in groups" :key="group.id" class="card">
              <header>
                <h2><Icon :name="group.id === 'daily' ? 'ph:sun-duotone' : 'ph:calendar-dots-duotone'" />{{ t('quests.' + group.id) }}</h2>
                <span class="capacity">{{ t('quests.builder.active', { n: group.active, max: MAX_ENABLED_QUESTS_PER_CADENCE }) }}</span>
              </header>
              <article v-for="row in group.rows" :key="row.id" :class="{ muted: !row.enabled }">
                <span :class="['token', row.metric]"><Icon :name="'ph:' + questTemplates[row.metric].icon + '-duotone'" /></span>
                <div class="detail">
                  <button class="name" :disabled="busy" @click="composer?.start(row)">{{ row.name }}</button>
                  <p>{{ t('quests.builder.' + row.metric) }} · {{ target(row) }}</p>
                  <p v-if="row.rewardTrophyId" class="prize">
                    <img v-if="prizeById.has(row.rewardTrophyId)" width="22" height="22" class="rounded-full" :src="prizeById.get(row.rewardTrophyId)?.art" alt="" />
                    {{ prizeById.get(row.rewardTrophyId)?.label ?? t('common.unknown') }}
                  </p>
                  <small v-if="!row.enabled">{{ t('quests.builder.paused') }}</small>
                  <small v-else-if="onlyTrophies && !prizes.some(item => item.enabled && item.id === row.rewardTrophyId)">{{ t('quests.builder.only') }}</small>
                </div>
                <span v-if="row.rewardPoints" class="amount"><Icon name="ph:coins-duotone" />+{{ bonusAmount(row.rewardPoints) }}</span>
                <span v-if="row.rewardTokens" class="amount"><Icon name="ph:ticket-duotone" />{{ t('tokens.count', { n: row.rewardTokens }) }}</span>
                <div class="operations">
                  <ToggleSwitch :aria-label="row.name" :model-value="row.enabled" :disabled="busy" @update:model-value="toggle(row, $event)" />
                  <button v-for="action in actions" :key="action.icon" class="tool" :disabled="busy"
                    :title="t(action.key)" :aria-label="t(action.key) + ' · ' + row.name" @click="action.run(row)">
                    <Icon :name="'ph:' + action.icon" />
                  </button>
                </div>
              </article>
              <p v-if="!group.rows.length" class="p-5">{{ t('quests.noQuests') }}</p>
            </section>
          </div>
        </div>
      </div>
      <AdminQuestRules v-show="page === 'rules'" :settings="settings" :rows="quests" :prizes="prizes" :busy="busy" @save="saveRules" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { QUEST_CADENCES, MAX_ENABLED_QUESTS_PER_CADENCE, effectiveRewardsMode } from '~~/shared/utils/quests';
import { questDraft, questTemplates, quotaFull, type AdminQuest, type QuestDraft, type QuestRules } from '~/utils/questAdmin';
import { trophyArt } from '~~/shared/utils/trophies';
import { duration } from '~/utils/questDisplay';
import { useNotificationStore } from '~/stores/notifications';

const { t, locale } = useI18n();
const { bonusAmount } = useBonusUnit();
const trophyName = useTrophyName();
const notices = useNotificationStore();
const busy = ref(false);
const route = useRoute();
const page = ref(route.query.rules ? 'rules' : 'quests');
const composer = useTemplateRef('composer');
const error = ref('');
const { data: freshSettings, refresh: refreshSettings } = await useFetch<QuestRules>('/api/admin/quests/settings');
const { data: freshQuests, refresh } = await useFetch<AdminQuest[]>('/api/admin/quests');
const { data: freshTrophies, refresh: refreshPrizes } = await useFetch('/api/admin/trophies');
const { data: freshBonus, refresh: refreshBonus } = await useFetch('/api/admin/bonus/settings');
// A failed refresh empties its data. Keep the last answer, or the composer closes and loses its draft.
function lastAnswer<T>(source: Ref<T | undefined>) {
  const last = shallowRef(source.value);
  watch(source, value => { if (value) last.value = value; }, { flush: 'sync' });
  return last;
}
const settings = lastAnswer(freshSettings);
const quests = lastAnswer(freshQuests);
const trophies = lastAnswer(freshTrophies);
const bonus = lastAnswer(freshBonus);
const unavailable = computed(() => !freshSettings.value || !freshQuests.value || !freshTrophies.value || !freshBonus.value);
const { data: branding } = await useSharedFetch<{ trophiesEnabled: boolean }>('/api/branding');
const onlyTrophies = computed(() => !!settings.value && effectiveRewardsMode(settings.value.mode, !!bonus.value?.enabled) === 'trophies_only');
const prizes = computed(() => trophies.value?.filter(item => item.metric === 'quest')
  .map(item => ({ id: item.id, label: trophyName(item), enabled: item.enabled, art: trophyArt(item.icon, item.image) })) ?? []);
const prizeById = computed(() => new Map(prizes.value.map(prize => [prize.id, prize])));
const requested = computed(() => prizes.value.find(prize => prize.id === route.query.reward &&
  !quests.value?.some(row => row.rewardTrophyId === prize.id) && !settings.value?.ladder.some(row => row.trophyId === prize.id)));
const groups = computed(() => QUEST_CADENCES.map(id => {
  const rows = quests.value?.filter(row => row.cadence === id) ?? [];
  return { id, rows, active: rows.filter(row => row.enabled).length };
}));
const actions = [
  { icon: 'pencil-simple', key: 'common.edit', run: (row: AdminQuest) => composer.value?.start(row) },
  { icon: 'copy', key: 'quests.builder.duplicate', run: (row: AdminQuest) => composer.value?.start(row, true) },
  { icon: 'trash', key: 'common.delete', run: remove },
];
function target(row: AdminQuest) {
  if (row.metric === 'seed_seconds') return duration(row.target, locale.value);
  return row.metric === 'bounty_points' ? bonusAmount(row.target) : row.target;
}

onMounted(() => {
  const row = quests.value?.find(q => q.id === route.query.quest);
  if (row) composer.value?.start(row);
  window.addEventListener('focus', refreshRewards);
});
onUnmounted(() => window.removeEventListener('focus', refreshRewards));
function refreshRewards() { void refreshPrizes(); }
async function reload() { await Promise.all([refresh(), refreshSettings(), refreshPrizes(), refreshBonus()]); }
async function perform(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await action();
    notices.success(t('common.saved'));
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    if (status === 409) await refreshSettings();
    error.value = t(status === 409 ? 'plugins.conflict' : status === 400 ? 'quests.builder.recheck' : 'common.error');
    notices.error(error.value);
    await refresh();
    await refreshPrizes();
  } finally { busy.value = false; }
}
function saveRules(body: QuestRules) {
  return perform(async () => {
    await $fetch('/api/admin/quests/settings', { method: 'PUT', body: { ...body, previous: settings.value } });
    void refreshNuxtData('shared:/api/branding');
    await refreshSettings();
  });
}
function toggle(row: AdminQuest, enabled: boolean) {
  if (enabled && quotaFull(quests.value ?? [], row.cadence, row.id)) {
    notices.error(t('quests.builder.full'));
    return;
  }
  return save({ ...questDraft(row.metric, row), enabled }, row.id, false);
}
function save(body: QuestDraft, id?: string, reset = true) {
  return perform(async () => {
    if (id) await $fetch(`/api/admin/quests/${id}`, { method: 'PUT', body });
    else await $fetch('/api/admin/quests', { method: 'POST', body });
    if (reset) composer.value?.reset();
    // Switched from the catalogue: the open draft must not switch it back.
    else if (id && composer.value?.editing === id) {
      const { draft } = composer.value;
      draft.enabled = body.enabled && !quotaFull(quests.value ?? [], draft.cadence, id);
    }
    await refresh();
  });
}
async function remove(row: AdminQuest) {
  if (!await requestConfirmation(t('quests.builder.remove', { name: row.name }))) return;
  await perform(async () => {
    await $fetch<unknown>(`/api/admin/quests/${row.id}` as string, { method: 'DELETE' });
    if (composer.value?.editing === row.id) composer.value?.reset();
    await refresh();
  });
}
</script>

<style scoped>
.studio { container-type:inline-size; font-size:14px; --accent:var(--site-tone,rgb(var(--free))); --pad:clamp(16px,1.8cqi,26px) }
nav,.tab,.visit,header,h2,.operations,.amount,.prize,.notice { display:flex; align-items:center; gap:8px }
nav { border-bottom:1px solid rgb(var(--line)); margin-bottom:22px; gap:24px; flex-wrap:wrap }
.tab { padding:0 2px 13px; border-bottom:2px solid transparent; font-weight:600; color:rgb(var(--ink-2)) }
.tab[aria-pressed=true] { border-color:currentColor; color:var(--accent) }
.tab .iconify,header .iconify { font-size:20px }
.visit { margin-inline-start:auto; font-size:13px; padding-bottom:12px; color:rgb(var(--ink-2)) }
.visit:hover,.name:hover { color:var(--accent) }
.notice { padding:12px 16px; border-radius:10px; background:rgb(var(--leech)/.1); margin-bottom:16px; flex-wrap:wrap }
.workspace { display:grid; grid-template-columns:minmax(0, .9fr) minmax(0,1.1fr); align-items:start; gap:22px }
.catalogue { display:grid; gap:18px; min-width:0; container-type:inline-size }
.card { border-radius:16px; overflow:hidden }
header { justify-content:space-between; padding:16px 18px; flex-wrap:wrap; background:rgb(var(--ink)/.025) }
h2 { font-size:16px; font-weight:600 }
header .iconify { color:var(--accent) }
.capacity { color:rgb(var(--ink-2)); font-size:12px; font-variant-numeric:tabular-nums }
article { padding:16px 18px; border-top:1px solid rgb(var(--line)); display:flex; flex-wrap:wrap; align-items:center; gap:12px }
.token { display:grid; place-items:center; color:var(--accent); background:color-mix(in srgb,currentColor 10%,transparent); font-size:21px; width:38px; height:38px; border-radius:11px }
.seed_seconds { color:rgb(var(--seed)) }
.approved_uploads { color:light-dark(#3959ba,#9cb2ff) }
.detail { min-width:130px; flex:1; overflow-wrap:anywhere }
.detail p,small { font-size:12px; color:rgb(var(--ink-2)); margin-top:3px }
.name { font-size:14px; font-weight:600; text-align:start }
.amount,.prize { font-size:13px; gap:5px; font-weight:500; overflow-wrap:anywhere }
.amount .iconify,.prize .iconify { color:rgb(var(--leech)); font-size:17px }
.operations { margin-inline-start:auto; gap:2px }
.operations [role=switch] { margin-inline-end:7px }
.tool { border-radius:6px; width:30px; height:34px; display:grid; place-items:center; font-size:17px; color:rgb(var(--ink-2)) }
.tool:hover { background:rgb(var(--ink)/.08); color:var(--accent) }
.tool:last-child:hover { color:#f47575 }
.muted .token,.muted .name { opacity:.62 }
@container (max-width:970px) { .workspace { grid-template-columns:minmax(0,1fr) } }
@container (max-width:520px) {
  nav { gap:10px; font-size:13px }
  .visit { display:none }
  .operations { width:100%; justify-content:end; gap:6px }
  .operations [role=switch] { margin-inline-end:auto }
  article { padding:12px 14px; gap:8px }
}
</style>
