<template>
  <div class="space-y-5">
    <div v-if="settings" class="card card-body space-y-4">
      <h2 class="font-semibold">{{ t('quests.title') }}</h2>
      <div class="grid gap-3 sm:grid-cols-3">
        <label class="space-y-1 text-sm">Mode
          <select v-model="settings.mode" class="input w-full"><option value="full">Full</option><option value="trophies_only">Trophies only</option><option value="off">Off</option></select>
        </label>
        <label class="space-y-1 text-sm">Threshold (seconds)
          <input v-model.number="settings.thresholdSeconds" class="input w-full" type="number" min="0" />
        </label>
        <label class="flex items-center gap-2 text-sm"><input v-model="settings.autoClaim" type="checkbox" /> Auto-claim completed quests</label>
      </div>
      <div class="grid grid-cols-3 gap-1 text-xs">
        <span class="font-semibold text-text-muted">{{ t('quests.milestoneDays') }}</span>
        <span class="font-semibold text-text-muted">{{ t('quests.milestonePoints') }}</span>
        <span class="font-semibold text-text-muted">{{ t('quests.milestoneTrophy') }}</span>
        <template v-for="step in settings.ladder" :key="step.days">
          <span class="text-center">{{ step.days }}</span>
          <input v-model.number="step.rewardPoints" class="input text-center" type="number" min="0" :max="500" />
          <input v-model.trim="step.trophyId" class="input text-center" type="text" :placeholder="t('quests.trophyIdPlaceholder')" />
        </template>
      </div>
      <button class="btn btn-primary" :disabled="busy" @click="saveSettings">{{ t('common.save') }}</button>
    </div>

    <div v-if="questsError" class="card card-body text-center text-red-400 text-sm space-y-2">
      {{ t('quests.loadFailed') }}
      <button class="btn btn-secondary" @click="refreshQuests">{{ t('common.refresh') }}</button>
    </div>

    <form class="card card-body grid gap-3 sm:grid-cols-4" @submit.prevent="create">
      <input v-model.trim="draft.name" class="input" required maxlength="80" placeholder="Name" />
      <select v-model="draft.cadence" class="input"><option value="daily">Daily</option><option value="weekly">Weekly</option></select>
      <select v-model="draft.metric" class="input"><option value="seed_seconds">Seed seconds</option><option value="approved_uploads">Approved uploads</option><option value="reseed_answers">Reseed answers</option><option value="bounty_points">Bounty points</option></select>
      <input v-model.number="draft.target" class="input" type="number" min="1" required placeholder="Target" />
      <input v-model.number="draft.rewardPoints" class="input" type="number" min="0" max="100" placeholder="Reward points" />
      <input v-model.trim="draft.rewardTrophyId" class="input" placeholder="Reward trophy ID (optional)" />
      <input v-model.trim="draft.description" class="input sm:col-span-2" maxlength="500" placeholder="Description" />
      <button class="btn btn-primary" :disabled="busy" type="submit">{{ t('common.add') }}</button>
    </form>
    <div class="card divide-y divide-border">
      <div v-for="quest in quests ?? []" :key="quest.id" class="p-3 flex flex-wrap items-center gap-3">
        <div class="min-w-0 flex-1"><strong>{{ quest.name }}</strong><p class="text-xs text-text-secondary">{{ quest.cadence }} · {{ quest.metric }} · {{ quest.target }} · {{ quest.rewardPoints }} pts</p></div>
        <label class="flex items-center gap-2 text-sm"><input v-model="quest.enabled" type="checkbox" @change="update(quest)" /> Enabled</label>
        <button class="btn text-red-400" :disabled="busy" @click="remove(quest.id)">{{ t('common.delete') }}</button>
      </div>
      <p v-if="!(quests ?? []).length" class="p-4 text-sm text-text-secondary">{{ t('quests.noQuests') }}</p>
    </div>
  </div>
</template>
<script setup lang="ts">
const { t } = useI18n();
const notices = useNotificationStore();
const busy = ref(false);
const { data: settings, refresh: refreshSettings } = await useFetch<any>('/api/admin/quests/settings');
const { data: quests, pending: questsPending, error: questsError, refresh } = await useFetch<any[]>('/api/admin/quests');
const refreshQuests = () => { questsError.value = undefined; void refresh(); };
const draft = reactive({ name: '', description: '', cadence: 'daily', metric: 'seed_seconds', target: 3600, rewardPoints: 0, rewardTrophyId: null as string | null, enabled: true, sortOrder: 0 });
async function saveSettings() {
  busy.value = true;
  try {
    // An emptied trophy input must be sent as null, not '': the settings
    // schema accepts null but rejects empty strings.
    const ladder = settings.value.ladder.map(step => ({
      ...step,
      trophyId: step.trophyId === '' ? null : step.trophyId,
    }));
    await $fetch('/api/admin/quests/settings', { method: 'PUT', body: { ...settings.value, ladder } });
    await refreshSettings();
    notices.success(t('common.saved'));
  } catch { notices.error(t('common.error')); } finally { busy.value = false; }
}
async function create() { busy.value = true; try { await $fetch('/api/admin/quests', { method: 'POST', body: draft }); Object.assign(draft, { name: '', description: '', target: 3600, rewardPoints: 0, rewardTrophyId: null }); await refresh(); } catch { notices.error(t('common.error')); } finally { busy.value = false; } }
async function update(quest: any) { busy.value = true; try { await $fetch(`/api/admin/quests/${quest.id}`, { method: 'PUT', body: { name: quest.name, description: quest.description, cadence: quest.cadence, metric: quest.metric, target: quest.target, rewardPoints: quest.rewardPoints, rewardTrophyId: quest.rewardTrophyId, enabled: quest.enabled, sortOrder: quest.sortOrder } }); } catch { notices.error(t('common.error')); await refresh(); } finally { busy.value = false; } }
async function remove(id: string) { if (!await requestConfirmation(t('common.delete'))) return; busy.value = true; try { await $fetch(`/api/admin/quests/${id}`, { method: 'DELETE' }); await refresh(); } catch { notices.error(t('common.error')); } finally { busy.value = false; } }
</script>