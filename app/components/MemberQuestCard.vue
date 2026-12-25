<template>
  <section v-if="data" class="card p-4 space-y-4" aria-labelledby="quest-card-title">
    <div class="flex items-center justify-between gap-3">
      <h2 id="quest-card-title" class="font-semibold">{{ t('quests.title') }}</h2>
      <span class="text-sm text-text-secondary">{{ t('quests.thisWeek') }}</span>
    </div>
    <div class="grid grid-cols-2 gap-3 text-sm">
      <div><span class="text-text-secondary">{{ t('quests.currentStreak') }}</span><strong class="block text-xl">{{ t('quests.days', { count: data.streak.current }) }}</strong></div>
      <div><span class="text-text-secondary">{{ t('quests.bestStreak') }}</span><strong class="block text-xl">{{ t('quests.days', { count: data.streak.longest }) }}</strong></div>
    </div>
    <div v-if="data.next" class="space-y-1 text-sm">
      <div class="flex justify-between"><span>{{ t('quests.next', { days: data.next.days }) }}</span><span>{{ data.streak.longest }} / {{ data.next.days }}</span></div>
      <div role="progressbar" :aria-valuenow="data.streak.longest" :aria-valuemax="data.next.days" class="meter"><div :style="{ width: Math.min(100, data.streak.longest / data.next.days * 100) + '%' }" /></div>
    </div>
    <div class="grid grid-cols-7 gap-1" :aria-label="t('quests.thisWeek')">
      <span v-for="day in data.week" :key="day.day" class="h-2 rounded-full" :class="[day.qualified ? 'bg-success' : 'bg-border', day.isToday ? 'ring-2 ring-current ring-offset-1' : '']" :title="day.day" />
    </div>
    <div class="grid grid-cols-8 gap-1" :aria-label="t('quests.bestStreak')">
      <template v-for="(day, index) in data.days" :key="day.day"><span class="h-2 rounded-full" :class="day.qualified ? 'bg-success' : 'bg-border'" :title="day.day" /></template>
    </div>
    <div v-if="claimError" class="text-center text-red-400 text-sm">{{ claimError }}</div>
    <template v-for="cadence in ['daily', 'weekly']" :key="cadence">
      <div v-if="data.quests.some(q => q.cadence === cadence)" class="space-y-2">
        <h3 class="text-sm font-semibold">{{ t('quests.' + cadence) }}</h3>
        <div v-for="quest in data.quests.filter(q => q.cadence === cadence)" :key="quest.id" class="rounded border border-border p-3">
          <div class="flex justify-between gap-2 items-start">
            <div class="flex-1 min-w-0">
              <span class="font-medium">{{ quest.name }}</span>
              <span v-if="quest.effectiveRewards.trophyId" class="ml-2 text-xs text-text-secondary" :title="t('quests.trophyReward')"><Icon name="ph:trophy" /> {{ rewardName(quest.effectiveRewards.trophyId) }}</span>
              <button v-if="quest.claimable" class="btn btn-primary !py-1 text-xs mt-2 ml-2" @click="claim(quest.id)">{{ t('quests.claim') }}</button>
              <span v-else-if="quest.claimed" class="text-success text-sm mt-2 ml-2">{{ t('quests.claimed') }}</span>
              <p v-if="quest.description" class="text-xs text-text-secondary mt-1">{{ quest.description }}</p>
            </div>
            <div class="text-right">
              <div class="mt-2 text-xs flex justify-end gap-3"><span>{{ formatProgress(quest.progress, quest.unit) }} / {{ formatProgress(quest.target, quest.unit) }}</span><span v-if="quest.effectiveRewards.points > 0">{{ quest.effectiveRewards.points }} {{ t('quests.points') }}</span></div>
              <span v-if="quest.effectiveRewards.trophyId && !quest.effectiveRewards.points" class="text-xs text-text-secondary block">{{ t('quests.trophyOnly') }}</span>
            </div>
          </div>
          <div role="progressbar" :aria-valuenow="quest.progress" :aria-valuemax="quest.target" class="meter"><div :style="{ width: Math.min(100, quest.progress / quest.target * 100) + '%' }" /></div>
        </div>
      </div>
    </template>
  </section>
</template>
<script setup lang="ts">
const { t } = useI18n();
const trophyName = useTrophyName();
const { data, refresh } = await useFetch<QuestState>('/api/quests');
const emit = defineEmits<{ rewarded: [] }>();
// While the page hydrates, refreshing only gives back what the server rendered
onNuxtReady(() => { if (data.value?.rewarded) emit('rewarded'); });
const claimError = ref<string | null>(null);
const rewardName = (id: string) => {
  const trophy = data.value?.trophies.find(item => item.id === id);
  return trophy ? trophyName(trophy) : t('quests.trophyReward');
};
const format = (n: number) => Math.round(n).toLocaleString();
const formatProgress = (value: number, unit: string) => {
  if (unit === 'seconds') {
    const hours = value / 3600;
    if (hours >= 1) return hours.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' ' + t('quests.hours');
    return Math.round(value / 60).toLocaleString() + ' ' + t('quests.minutes');
  }
  return format(value);
};
async function claim(questId: string) {
  claimError.value = null;
  try {
    await $fetch('/api/quests/claim', { method: 'POST', body: { questId } });
    await refresh();
    emit('rewarded');
  } catch {
    claimError.value = t('quests.claimFailed');
  }
}
interface QuestReward {
  points: number;
  trophyId: string | null;
  hasReward: boolean;
}
interface QuestEntry {
  id: string;
  name: string;
  description: string;
  cadence: string;
  metric: string;
  target: number;
  sortOrder: number;
  unit: 'seconds' | 'count' | 'points';
  progress: number;
  complete: boolean;
  claimed: boolean;
  claimable: boolean;
  periodStart: string;
  rewardPoints: number;
  rewardTrophyId: string | null;
  effectiveRewards: QuestReward;
}
interface Streak {
  current: number;
  longest: number;
  best: number;
  today: string;
  todayQualified: boolean;
  qualifiedCount: number;
}
interface QuestState {
  mode: string;
  bonusEnabled: boolean;
  autoClaim: boolean;
  thresholdSeconds: number;
  streak: Streak;
  days: { day: string; seedSeconds: number; qualified: boolean }[];
  week: { day: string; seedSeconds: number; qualified: boolean; isToday: boolean }[];
  ladder: { days: number; rewardPoints: number; trophyId: string | null; effectivePoints: number; effectiveTrophyId: string | null; hasReward: boolean; reached: boolean; granted: boolean }[];
  next: { days: number; effectivePoints: number; effectiveTrophyId: string | null; hasReward: boolean } | null;
  grants: number[];
  trophies: { id: string; name: string; nameKey?: string }[];
  quests: QuestEntry[];
  autoClaimed: string[];
  rewarded: boolean;
}
</script>
<style scoped>
.meter {
  height: 8px;
  width: 100%;
  background-color: rgb(var(--surface));
  border-radius: 4px;
  overflow: hidden;
}
.meter > div {
  height: 100%;
  background-color: rgb(var(--seed));
}
</style>
