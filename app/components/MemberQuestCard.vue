<template>
  <section v-if="data" class="quest-board" :class="{ compact }" aria-labelledby="quest-card-title">
    <h2 id="quest-card-title" class="sr-only">{{ t('quests.title') }}</h2>
    <QuestStreak v-if="!compact || !groups.length" :state="data" :reward-name="rewardName" :preview="preview" :backdrop="options?.questBackdrop" />
    <div v-if="options?.link || (groups.length && options?.heading !== false) || ready.length > 1" class="toolbar">
      <h3 v-if="groups.length && options?.heading !== false">
        {{ options?.title || t('quests.nav.label') }}
        <span>{{ data.quests.filter(q => q.complete).length }} / {{ data.quests.length }}</span>
      </h3>
      <NuxtLink v-if="options?.link" to="/trophies" class="all-link">{{ t('rewards.title') }} <Icon name="ph:arrow-up-right" /></NuxtLink>
      <button v-if="ready.length > 1" type="button" class="btn btn-secondary" :disabled="preview || !!busy" @click="claim(ready)">
        <Icon name="ph:gift-duotone" />{{ t('quests.claimAll', { count: ready.length }) }}
      </button>
    </div>
    <div v-if="groups.length" class="groups">
      <section v-for="group in groups" :key="group.cadence" class="card group-panel">
        <header>
          <h3><Icon :name="group.cadence === 'daily' ? 'ph:sun-duotone' : 'ph:calendar-dots-duotone'" />{{ t('quests.' + group.cadence) }}</h3>
          <span><Icon name="ph:clock" />{{ t('quests.reset', { time: group.reset }) }}</span>
        </header>
        <article v-for="quest in group.quests" :key="quest.id" :class="{ complete: quest.complete, claimed: quest.claimed }">
          <span class="symbol" :class="quest.metric"><Icon :name="icons[quest.metric]" /></span>
          <div class="objective">
            <h4>{{ quest.name }}</h4>
            <p v-if="!compact && quest.description">{{ quest.description }}</p>
          </div>
          <div class="rewards">
            <span v-if="quest.effectiveRewards.points"><Icon name="ph:coins-duotone" />+{{ bonusAmount(quest.effectiveRewards.points) }}</span>
            <span v-if="quest.effectiveRewards.tokens"><Icon name="ph:ticket-duotone" />{{ t('tokens.count', { n: quest.effectiveRewards.tokens }) }}</span>
            <span v-if="quest.effectiveRewards.trophyId" :title="t('quests.trophyReward')">
              <Icon name="ph:trophy-duotone" />{{ rewardName(quest.effectiveRewards.trophyId) }}
            </span>
          </div>
          <div class="status">
            <div class="progress">
              <Icon v-if="quest.complete" name="ph:check-circle-fill" />
              <bdi>{{ progress(quest) }}</bdi>
              <progress v-if="!quest.complete" :value="quest.progress" :max="quest.target" :aria-label="quest.name" :aria-valuetext="progress(quest)" />
            </div>
            <button v-if="quest.claimable" type="button" class="btn btn-primary" :disabled="preview || !!busy"
              :aria-busy="busy === quest.id" @click="claim([quest])">
              <Icon :name="busy === quest.id ? 'ph:spinner' : 'ph:gift'" :class="{ 'animate-spin': busy === quest.id }" />
              {{ t('quests.claim') }}
            </button>
            <span v-else-if="quest.claimed" class="receipt">{{ t('quests.claimed') }}</span>
          </div>
          <p v-if="failed.includes(quest.id) && !quest.claimed" class="failure" role="alert">{{ t('quests.claimFailed') }}</p>
        </article>
      </section>
    </div>
    <p class="sr-only" role="status">{{ receipt }}</p>
  </section>
  <p v-else-if="error && error.statusCode !== 404" class="card p-4" role="alert">
    {{ t('quests.loadFailed') }} <button class="btn btn-secondary" @click="reload()">{{ t('common.refresh') }}</button>
  </p>
</template>

<script setup lang="ts">
import type { QuestState } from '~~/server/utils/quests';
import type { BlockOptions } from '~~/shared/utils/homeOptions';
import { periodBounds, utcDayKey } from '~~/shared/utils/quests';
import { duration, grantedQuests, timeLeft } from '~/utils/questDisplay';

type Entry = QuestState['quests'][number];
const emit = defineEmits<{ rewarded: [] }>();
const { bonusAmount } = useBonusUnit();
const { t, locale } = useI18n();
const trophyName = useTrophyName();
const props = defineProps<{ options?: BlockOptions<'quests'>; preview?: boolean }>();
const compact = computed(() => props.options?.density === 'compact');
const now = useState('quest-clock', () => Date.now());
// Do not register a rewards endpoint in the editor, even for global data refreshes.
const { data: live, error, refresh } = props.preview
  ? { data: ref(null), error: ref(null), refresh: async () => {} }
  : await useFetch<QuestState & { rewarded: boolean }>('/api/quests', { key: 'quests:member' });
const sample = props.preview ? (await import('~/utils/previewQuests')).previewQuests : null;
const data = computed(() => sample ? sample(now.value, t) : live.value);
const busy = ref('');
const failed = ref<string[]>([]);
const ready = computed(() => data.value?.quests.filter(q => q.claimable) ?? []);
const receipt = ref('');
const icons = {
  approved_uploads: 'ph:upload-simple-duotone', seed_seconds: 'ph:timer-duotone',
  reseed_answers: 'ph:arrows-clockwise-duotone', bounty_points: 'ph:target-duotone',
};

let timer: ReturnType<typeof setInterval>;
function rewarded() {
  emit('rewarded');
  void refreshBarBalance();
}
// Reading the board can grant rewards. A claim waits for a pending read, so its answer stays the last one.
let reading: Promise<void> | undefined;
function reload() {
  return reading ??= refresh().then(() => {
    if (live.value?.rewarded) rewarded();
  }).finally(() => { reading = undefined; });
}
// Refresh the balance after hydration if automatic rewards were granted on load.
onNuxtReady(() => { if (live.value?.rewarded) rewarded(); });
onMounted(() => {
  now.value = Date.now();
  if (props.preview) return;
  timer = setInterval(async () => {
    now.value = Date.now();
    if (!busy.value && data.value && utcDayKey(now.value) !== data.value.streak.today) {
      await reload();
    }
  }, 60_000);
});
onUnmounted(() => clearInterval(timer));

const groups = computed(() => (['daily', 'weekly'] as const).flatMap(cadence => {
  const quests = data.value?.quests.filter(q => q.cadence === cadence);
  if (!quests?.length) return [];
  const { endMs } = periodBounds(cadence, Date.parse(quests[0]!.periodStart));
  const reset = timeLeft(endMs - now.value, locale.value);
  return [{ cadence, quests, reset }];
}));

function rewardName(id: string) {
  const trophy = data.value?.trophies.find(item => item.id === id);
  return trophy ? trophyName(trophy) : t('quests.trophyReward');
}

function progress(quest: Entry) {
  const format = (n: number) => quest.unit === 'seconds' ? duration(n, locale.value) : n.toLocaleString(locale.value);
  const current = format(Math.min(quest.progress, quest.target));
  const value = t('quests.progress', { current, target: format(quest.target) });
  return quest.unit === 'points' ? bonusAmount(value) : value;
}

async function claim(entries: Entry[]) {
  if (props.preview || busy.value) return;
  failed.value = [];
  const received = new Map<string, string>();
  const memberId = data.value?.memberId;
  let answered = false;
  let outdated = false;
  // Each response contains the full board. Apply them in order, even after a partial failure.
  busy.value = entries[0]?.id ?? '';
  try {
    await reading;
    for (const quest of entries) {
      busy.value = quest.id;
      try {
        const result = await $fetch('/api/quests/claim', { method: 'POST', body: {
          questId: quest.id, periodStart: quest.periodStart, memberId,
        } });
        live.value = result;
        answered = true;
        for (const { id, name } of grantedQuests(result, quest.id)) received.set(id, name);
      } catch (error) {
        failed.value.push(quest.id);
        // Another account or another day: the rest of the batch is outdated too
        outdated = (error as { statusCode?: number }).statusCode === 409;
        if (outdated) break;
      }
    }
    receipt.value = received.size ? t('quests.claimed') + ' · ' + [...received.values()].join(', ') : '';
    if (answered) rewarded();
    if (outdated) await reload();
  } finally {
    busy.value = '';
  }
}
</script>

<style scoped>
.quest-board { container-type:inline-size }
.toolbar,.toolbar h3,.all-link { display:flex; align-items:center; gap:9px; flex-wrap:wrap }
.toolbar { margin:16px 0 12px; justify-content:space-between; min-height:36px }
.toolbar h3 { overflow-wrap:anywhere; font:600 21px/1.3 var(--display,var(--font-heading)); letter-spacing:-.03em }
.toolbar h3 span { font:500 13px/1.4 var(--font-sans); color:rgb(var(--ink-2)); letter-spacing:0 }
.toolbar .btn { font-size:13px }
.toolbar .btn:last-child { margin-inline-start:auto }
.all-link { font-size:13px; color:var(--tone); margin-inline-start:auto }
.all-link:hover { text-decoration:underline }
.all-link + .btn:last-child { margin-inline-start:6px }
@container (max-width:510px) {
  .all-link + .btn:last-child { flex-basis:100%; margin-inline-start:0 }
}
.compact .toolbar:first-of-type { margin-top:0 }
.streak + .groups { margin-top:16px }
.compact article { padding-block:10px; row-gap:4px }
.compact .symbol { grid-row:1/3 }
.compact .status { min-height:28px }
.toolbar .iconify { font-size:18px; color:var(--tone) }
.groups { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,390px),1fr)); gap:18px; align-items:start }
.group-panel { min-width:0; container-type:inline-size; overflow-wrap:anywhere }
header,header h3,header span,.rewards span,.status,.progress { display:flex; align-items:center; gap:7px }
header { padding:15px 20px; justify-content:space-between; flex-wrap:wrap }
header h3 { font:600 17px/1.3 var(--display,var(--font-heading)); letter-spacing:-.025em }
header h3 .iconify { font-size:22px; color:var(--tone) }
header span { color:rgb(var(--ink-2)); font-size:12px; gap:4px }
header span .iconify { font-size:14px }
article { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:10px 12px; align-items:start; border-top:1px solid rgb(var(--line)); padding:17px 20px }
.symbol { display:grid; place-items:center; width:39px; height:39px; font-size:22px; border-radius:12px; color:var(--tone); background:var(--wash) }
.seed_seconds { color:rgb(var(--seed)); background:rgb(var(--seed)/.1) }
.approved_uploads { color:color-mix(in srgb,#698aff 76%,rgb(var(--ink))); background:#698aff1a }
.bounty_points { color:rgb(var(--leech)); background:rgb(var(--leech)/.1) }
h4 { font-size:15px; font-weight:600; line-height:1.35; letter-spacing:-.015em }
.objective p { color:rgb(var(--ink-2)); font-size:13px; margin-top:3px; line-height:1.4 }
.rewards { display:grid; justify-items:end; gap:3px; font-weight:600; font-size:13px; line-height:1.45; text-align:end; max-width:32cqi }
.rewards span { gap:5px }
.rewards span + span { font-size:12px; font-weight:500; color:rgb(var(--ink-2)) }
.rewards .iconify { font-size:18px; color:rgb(var(--leech)); flex:none }
.status { grid-column:2/-1; justify-content:space-between; min-height:36px; flex-wrap:wrap; gap:5px }
.status .btn { font-size:13px; font-weight:600; padding-inline:16px }
.status .btn .iconify { font-size:16px }
.progress,.receipt { font-variant-numeric:tabular-nums; color:rgb(var(--ink-2)); font-size:13px; font-weight:500 }
.progress { flex:auto; flex-wrap:wrap; gap:5px 10px }
.complete .progress { gap:5px }
.complete .progress .iconify { color:rgb(var(--seed)); font-size:18px }
.receipt { color:color-mix(in srgb,rgb(var(--seed)) 70%,rgb(var(--ink))); padding-inline:8px }
progress { appearance:none; border:none; height:6px; border-radius:8px; overflow:hidden; background:rgb(var(--ink)/.11); color:var(--tone); order:-1; flex:1 1 80px; width:0 }
progress::-webkit-progress-bar { background:transparent }
progress::-webkit-progress-value { background:currentColor; border-radius:8px }
progress::-moz-progress-bar { background:currentColor }
.failure { grid-column:2/-1; font-size:13px; color:rgb(var(--danger)) }
@container (max-width:385px) {
  header,article { padding:14px }
  article { grid-template-columns:auto 1fr; gap:9px }
  .symbol { width:32px; height:32px; font-size:19px; border-radius:9px }
  .rewards { grid-column:2; justify-items:start; max-width:100%; display:flex; flex-wrap:wrap; column-gap:10px; text-align:start }
  .compact .symbol { grid-row:auto }
  .status,.failure { grid-column:1/-1 }
  .status .btn { padding-inline:12px }
}
</style>
