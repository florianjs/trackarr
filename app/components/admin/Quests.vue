<template>
  <div class="space-y-5">
    <div v-if="settings" class="card card-body space-y-4">
      <h2 class="font-semibold">{{ t('quests.title') }}</h2>
      <div class="grid gap-3 sm:grid-cols-3">
        <label class="space-y-1 text-sm">
          {{ t('quests.mode') }}
          <select v-model="settings.mode" class="input w-full">
            <option value="full">{{ t('quests.modeFull') }}</option>
            <option value="trophies_only">{{ t('quests.modeTrophiesOnly') }}</option>
            <option value="off">{{ t('quests.modeOff') }}</option>
          </select>
        </label>
        <label class="space-y-1 text-sm">
          {{ t('quests.threshold') }}
          <input v-model.number="settings.thresholdSeconds" class="input w-full" type="number" min="0" max="86400" />
        </label>
        <label class="flex items-center gap-2 text-sm"><input v-model="settings.autoClaim" type="checkbox" /> {{ t('quests.autoClaim') }}</label>
      </div>
      <div class="grid grid-cols-3 gap-1 text-xs">
        <span class="font-semibold text-text-muted">{{ t('quests.milestoneDays') }}</span>
        <span class="font-semibold text-text-muted">{{ t('quests.milestonePoints') }}</span>
        <span class="font-semibold text-text-muted">{{ t('quests.milestoneTrophy') }}</span>
        <template v-for="step in settings.ladder" :key="step.days">
          <span class="text-center">{{ step.days }}</span>
          <input v-model.number="step.rewardPoints" class="input text-center" type="number" min="0" :max="500" />
          <select v-model="step.trophyId" class="input" :aria-label="t('quests.milestoneTrophy')">
            <option :value="null">{{ t('quests.noTrophy') }}</option>
            <option v-for="trophy in rewards" :key="trophy.id" :value="trophy.id">{{ trophyName(trophy) }}</option>
          </select>
        </template>
      </div>
      <p class="text-xs text-text-secondary">{{ t('quests.milestoneHelp', { condition: t('rewards.quest') }) }}</p>
      <button class="btn btn-primary" :disabled="busy" @click="saveSettings">{{ t('common.save') }}</button>
    </div>

    <div v-if="questsError" class="card card-body text-center text-red-400 text-sm space-y-2">
      {{ t('quests.loadFailed') }}
      <button class="btn btn-secondary" @click="refresh()">{{ t('common.refresh') }}</button>
    </div>

    <form class="card card-body grid gap-3 sm:grid-cols-4" @submit.prevent="create">
      <input v-model.trim="draft.name" class="input" required maxlength="80" :placeholder="t('quests.placeholderName')" />
      <select v-model="draft.cadence" class="input">
        <option value="daily">{{ t('quests.daily') }}</option>
        <option value="weekly">{{ t('quests.weekly') }}</option>
      </select>
      <select v-model="draft.metric" class="input">
        <option v-for="metric in QUEST_METRICS" :key="metric" :value="metric">{{ t(metricLabels[metric]) }}</option>
      </select>
      <input v-model.number="draft.target" class="input" type="number" min="1" required :placeholder="t('quests.placeholderTarget')" />
      <input v-model.number="draft.rewardPoints" class="input" type="number" min="0" max="100" :placeholder="t('quests.placeholderRewardPoints')" />
      <select v-model="draft.rewardTrophyId" class="input" :aria-label="t('quests.milestoneTrophy')">
        <option :value="null">{{ t('quests.noTrophy') }}</option>
        <option v-for="trophy in rewards" :key="trophy.id" :value="trophy.id">{{ trophyName(trophy) }}</option>
      </select>
      <input v-model.trim="draft.description" class="input sm:col-span-2" maxlength="500" :placeholder="t('quests.placeholderDescription')" />
      <button class="btn btn-primary" :disabled="busy" type="submit">{{ t('common.add') }}</button>
    </form>
    <div class="card divide-y divide-border">
      <div v-for="quest in quests" :key="quest.id" class="p-3 flex flex-wrap items-center gap-3">
        <div class="min-w-0 flex-1"><strong>{{ quest.name }}</strong><p class="text-xs text-text-secondary">{{ t('quests.' + quest.cadence) }} · {{ t(metricLabels[quest.metric]) }} · {{ quest.target }} · {{ quest.rewardPoints }} {{ t('quests.points') }}</p></div>
        <label class="flex items-center gap-2 text-sm"><input v-model="quest.enabled" type="checkbox" @change="update(quest)" :disabled="busy" /> {{ t('common.enabled') }}</label>
        <button class="btn text-red-400" :disabled="busy" @click="remove(quest.id)">{{ t('common.delete') }}</button>
      </div>
      <p v-if="quests?.length === 0" class="p-4 text-sm text-text-secondary">{{ t('quests.noQuests') }}</p>
    </div>
  </div>
</template>
<script setup lang="ts">
import { QUEST_METRICS, type QuestCadence, type QuestMetric } from '~~/shared/utils/quests';
import { useNotificationStore } from '~/stores/notifications';

const { t } = useI18n();
const trophyName = useTrophyName();
const notices = useNotificationStore();
const busy = ref(false);
const { data: settings, refresh: refreshSettings } = await useFetch<QuestSettings>('/api/admin/quests/settings');
const { data: quests, error: questsError, refresh } = await useFetch<Quest[]>('/api/admin/quests');
const { data: trophies } = await useFetch('/api/admin/trophies');
const rewards = computed(() => trophies.value?.filter(trophy => trophy.metric === 'quest') ?? []);
const metricLabels: Record<QuestMetric, string> = {
  seed_seconds: 'quests.metricSeedSeconds',
  approved_uploads: 'quests.metricApprovedUploads',
  reseed_answers: 'quests.metricReseedAnswers',
  bounty_points: 'quests.metricBountyPoints',
};
const draft = reactive<QuestDraft>({ name: '', description: '', cadence: 'daily', metric: 'seed_seconds', target: 3600, rewardPoints: 0, rewardTrophyId: null, enabled: true, sortOrder: 0 });
async function saveSettings() {
  busy.value = true;
  try {
    await $fetch('/api/admin/quests/settings', { method: 'PUT', body: settings.value });
    await refreshSettings();
    notices.success(t('common.saved'));
  } catch { notices.error(t('common.error')); } finally { busy.value = false; }
}
async function create() {
  busy.value = true;
  try {
    await $fetch('/api/admin/quests', { method: 'POST', body: draft });
    Object.assign(draft, { name: '', description: '', target: 3600, rewardPoints: 0, rewardTrophyId: null });
    await refresh();
  } catch { notices.error(t('common.error')); } finally { busy.value = false; }
}
async function update(quest: Quest) {
  busy.value = true;
  try {
    await $fetch(`/api/admin/quests/${quest.id}`, { method: 'PUT', body: { name: quest.name, description: quest.description, cadence: quest.cadence, metric: quest.metric, target: quest.target, rewardPoints: quest.rewardPoints, rewardTrophyId: quest.rewardTrophyId, enabled: quest.enabled, sortOrder: quest.sortOrder } });
  } catch { notices.error(t('common.error')); await refresh(); } finally { busy.value = false; }
}
async function remove(id: string) {
  if (!await requestConfirmation(t('common.delete'))) return;
  busy.value = true;
  try {
    await $fetch<unknown>(`/api/admin/quests/${id}` as string, { method: 'DELETE' });
    await refresh();
  } catch { notices.error(t('common.error')); } finally { busy.value = false; }
}
interface QuestSettings {
  mode: string;
  autoClaim: boolean;
  thresholdSeconds: number;
  ladder: { days: number; rewardPoints: number; trophyId: string | null }[];
}
interface Quest {
  id: string;
  name: string;
  description: string;
  cadence: QuestCadence;
  metric: QuestMetric;
  target: number;
  rewardPoints: number;
  rewardTrophyId: string | null;
  enabled: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}
interface QuestDraft {
  name: string;
  description: string;
  cadence: QuestCadence;
  metric: QuestMetric;
  target: number;
  rewardPoints: number;
  rewardTrophyId: string | null;
  enabled: boolean;
  sortOrder: number;
}
</script>
