<template>
  <section ref="panel" class="composer card">
    <header>
      <h2>{{ t(editing ? 'quests.builder.edit' : 'quests.builder.create') }}</h2>
      <button v-if="step || editing" class="btn btn-ghost" :disabled="busy" @click="reset">{{ t('common.cancel') }}</button>
    </header>
    <ol>
      <li v-for="(key,i) in ['action','goal','reward']" :key="key" :aria-current="step === i ? 'step' : undefined">
        <button type="button" :disabled="i >= step || busy" @click="go(i)">
          <b><Icon v-if="i < step" name="ph:check-bold" /><template v-else>{{ i+1 }}</template></b>
          {{ t('quests.builder.' + key) }}
        </button>
      </li>
    </ol>

    <div v-if="step === 0" class="choices">
      <h3>{{ t('quests.builder.choose') }}</h3>
      <p>{{ t('quests.builder.guide') }}</p>
      <div class="templates">
        <button v-for="metric in QUEST_METRICS" :key="metric" type="button" :data-metric="metric" :disabled="busy" @click="pick(metric)">
          <img :src="questImage(questTemplates[metric].scene, true)" alt="" />
          <span><Icon :name="'ph:' + questTemplates[metric].icon + '-duotone'" />
            {{ t('quests.builder.' + metric) }} <Icon name="ph:arrow-right" class="rtl:rotate-180" />
          </span>
        </button>
      </div>
    </div>

    <form v-else @submit.prevent="submit">
      <fieldset :disabled="busy">
        <template v-if="step === 1">
          <div>
            <h3>{{ t('quests.builder.' + draft.metric) }}</h3>
            <p>{{ t('quests.builder.hint_' + draft.metric) }}</p>
          </div>
          <div>
            <div class="frequency">
              <button v-for="period in QUEST_CADENCES" :key="period" type="button" :aria-pressed="draft.cadence === period"
                @click="draft.cadence = period">
                <Icon :name="period === 'daily' ? 'ph:sun' : 'ph:calendar-dots'" />{{ t('quests.builder.' + period) }}
              </button>
            </div>
            <p>{{ t('quests.builder.reset_' + draft.cadence) }}</p>
          </div>
          <div v-if="draft.metric === 'seed_seconds'">
            <h4>{{ t('quests.builder.goal') }} · {{ t('quests.builder.max', { n: duration(limit, locale) }) }}</h4>
            <AdminQuestDuration v-model="draft.target" :max="limit" />
          </div>
          <label v-else>{{ draft.metric === 'bounty_points' ? unitName || t('quests.milestonePoints') : t('quests.builder.' + draft.metric) }}
            <input v-model.number="draft.target" name="target" class="input" type="number" min="1" :max="limit" required />
          </label>
          <p v-if="!targetValid" role="alert">{{ t('quests.builder.range', { max: draft.metric === 'seed_seconds' ? duration(limit,locale) : limit }) }}</p>
          <label>{{ t('common.name') }}
            <input v-model="draft.name" name="name" class="input" maxlength="80" required />
          </label>
          <label>{{ t('common.description') }} <small>({{ t('common.optional') }})</small>
            <textarea v-model="draft.description" class="input" maxlength="500" rows="2" :placeholder="t('quests.builder.hint_' + draft.metric)" />
          </label>
        </template>

        <template v-else>
          <div>
            <h3>{{ t('quests.builder.reward') }}</h3>
            <p>{{ t(onlyTrophies ? 'quests.builder.only' : 'quests.builder.required', { unit: unitName || t('bonus.unit') }) }}</p>
          </div>
          <label v-if="!onlyTrophies">{{ unitName || t('quests.milestonePoints') }} · {{ t('quests.builder.max', { n: QUEST_REWARD_POINTS_MAX }) }}
            <input v-model.number="draft.rewardPoints" class="input" name="points" type="number" min="0" :max="QUEST_REWARD_POINTS_MAX" required />
          </label>
          <label v-if="!onlyTrophies">{{ t('tokens.name') }} · {{ t('quests.builder.max', { n: QUEST_REWARD_TOKENS_MAX }) }}
            <input v-model.number="draft.rewardTokens" class="input" name="tokens" type="number" min="0" step="1" :max="QUEST_REWARD_TOKENS_MAX" required />
          </label>
          <div>
            <label>{{ t('quests.builder.prize') }}
              <select v-model="draft.rewardTrophyId" class="input" name="trophy">
                <option :value="null">{{ t('quests.noTrophy') }}</option>
                <option v-for="item in prizes" :key="item.id" :value="item.id" :disabled="taken.has(item.id) || !item.enabled">
                  {{ item.label }} {{ !item.enabled ? ' · ' + t('common.disabled') : taken.has(item.id) ? ' · ' + t('quests.builder.used') : '' }}
                </option>
              </select>
            </label>
            <p class="links">
              <NuxtLink to="/admin/trophies?new=quest" target="_blank">{{ t('quests.builder.newPrize') }} ↗</NuxtLink>
              <button type="button" :title="t('common.refresh')" :aria-label="t('common.refresh')" @click="emit('refresh')"><Icon name="ph:arrows-clockwise" /></button>
            </p>
          </div>
          <div class="sample">
            <h4><Icon name="ph:eye" />{{ t('quests.builder.preview') }} · {{ t('quests.builder.' + draft.cadence) }}</h4>
            <div><strong>{{ draft.name }}</strong><b v-if="!onlyTrophies && draft.rewardPoints">+{{ bonusAmount(draft.rewardPoints) }}</b></div>
            <div v-if="!onlyTrophies && draft.rewardTokens" class="prize"><Icon name="ph:ticket-duotone" />{{ t('tokens.count', { n: draft.rewardTokens }) }}</div>
            <p v-if="draft.description">{{ draft.description }}</p>
            <div v-if="prize" class="prize"><img :src="prize.art" width="30" height="30" alt="" class="rounded-full" />{{ prize.label }}</div>
            <div class="progress"><span />0 / {{ objective }}</div>
          </div>
          <div>
            <label class="activate"><ToggleSwitch v-model="draft.enabled" :disabled="full || busy" :aria-label="t('quests.builder.activate')" />{{ t('quests.builder.activate') }}</label>
            <p v-if="full">{{ t('quests.builder.full') }}</p>
            <p v-if="!rewardValid" role="alert">{{ t('quests.builder.missing') }}</p>
          </div>
        </template>
        <footer>
          <button type="button" class="btn btn-secondary" @click="go(step-1)">{{ t('common.previous') }}</button>
          <button type="submit" class="btn btn-primary" :disabled="!valid || busy">
            {{ step === 1 ? t('common.next') : t(!draft.enabled ? 'quests.builder.pauseSave' : editing ? 'common.save' : 'quests.builder.create') }}
            <Icon :name="step === 1 ? 'ph:arrow-right' : 'ph:check'" class="rtl:rotate-180" />
          </button>
        </footer>
      </fieldset>
    </form>
  </section>
</template>

<script setup lang="ts">
import { QUEST_CADENCES, QUEST_METRICS, QUEST_REWARD_POINTS_MAX, type QuestMetric } from '~~/shared/utils/quests';
import { QUEST_REWARD_TOKENS_MAX } from '~~/shared/utils/freeleechTokens';
import { questImage } from '~~/shared/utils/questBackgrounds';
import { questDraft, questTemplates, quotaFull, seedLimit, takenTrophies, type AdminQuest, type QuestDraft, type QuestPrize, type QuestRules } from '~/utils/questAdmin';
import { duration } from '~/utils/questDisplay';

const props = defineProps<{ rows: AdminQuest[]; rules: QuestRules; prizes: QuestPrize[]; busy: boolean; onlyTrophies: boolean }>();
const emit = defineEmits<{ save: [body: QuestDraft, id?: string]; refresh: [] }>();
const { t, locale } = useI18n();
const { unitName, bonusAmount } = useBonusUnit();
const panel = ref<HTMLElement>();
const route = useRoute();
const editing = ref<string>();
const step = ref(0);
const draft = ref(questDraft('seed_seconds'));
const full = computed(() => quotaFull(props.rows, draft.value.cadence, editing.value));
const taken = computed(() => takenTrophies(props.rows, props.rules.ladder, editing.value));
const prize = computed(() => props.prizes.find(item => item.id === draft.value.rewardTrophyId));
const limit = computed(() => draft.value.metric === 'seed_seconds' ? seedLimit(draft.value.cadence) : 1_000_000_000);
const targetValid = computed(() => draft.value.target > 0 && draft.value.target <= limit.value);
const rewardValid = computed(() => {
  const { rewardTrophyId, rewardPoints, rewardTokens } = draft.value;
  if (rewardTrophyId && (!prize.value?.enabled || taken.value.has(rewardTrophyId))) return false;
  return !!rewardTrophyId || (!props.onlyTrophies && (rewardPoints > 0 || rewardTokens > 0));
});
const valid = computed(() => draft.value.name.trim() && targetValid.value && (step.value === 1 || rewardValid.value));
const objective = computed(() => {
  const { metric, target } = draft.value;
  if (metric === 'seed_seconds') return duration(target, locale.value);
  return metric === 'bounty_points' ? bonusAmount(target) : target;
});

function go(to: number) {
  step.value = to;
  if (panel.value && panel.value.getBoundingClientRect().top < 72) panel.value.scrollIntoView({ block: 'start' });
}
function reset() {
  draft.value = questDraft('seed_seconds');
  editing.value = undefined;
  go(0);
}
async function start(row: AdminQuest, copy = false) {
  if (step.value && !await requestConfirmation(t('quests.builder.discard'))) return;
  editing.value = copy ? undefined : row.id;
  draft.value = questDraft(row.metric, row);
  if (copy) {
    draft.value.name = (t('common.copy') + ' · ' + row.name).slice(0,80);
    draft.value.rewardTrophyId = null;
    draft.value.enabled = false;
  }
  applyRequested();
  go(1);
}
function applyRequested() {
  const reward = route.query.reward;
  if (!draft.value.rewardTrophyId && typeof reward === 'string' && !taken.value.has(reward)
      && props.prizes.some(p => p.enabled && p.id === reward)) draft.value.rewardTrophyId = reward;
}
function pick(metric: QuestMetric) {
  const d = draft.value;
  if (!editing.value && (!d.name || d.name === t('quests.builder.' + d.metric))) d.name = t('quests.builder.' + metric);
  if (metric !== d.metric) {
    d.metric = metric;
    d.target = questTemplates[metric].target;
    if (!editing.value) d.rewardPoints = questTemplates[metric].bonus;
  }
  applyRequested();
  if (!editing.value && props.onlyTrophies) d.rewardPoints = 0;
  go(1);
}
watch(full, value => { if (value) draft.value.enabled = false; });
function submit() {
  if (!valid.value || props.busy) return;
  if (step.value === 1) {
    if (full.value) draft.value.enabled = false;
    go(2);
    return;
  }
  emit('save', { ...draft.value, enabled: !full.value && draft.value.enabled }, editing.value);
}
defineExpose({ start, reset, editing, draft });
</script>

<style scoped>
.composer { padding:var(--pad); border-radius:16px; scroll-margin-top:86px; min-width:0; container-type:inline-size }
header,footer,.links,.activate,.sample div,.sample h4 { display:flex; gap:9px; align-items:center }
header,footer,.sample div,.links { justify-content:space-between }
h2 { font:600 22px/1.3 var(--display,sans-serif); letter-spacing:-.03em }
ol { display:flex; margin:18px 0 24px; font-size:13px }
li { flex:1; display:flex; align-items:center; gap:8px; color:rgb(var(--ink-2)) }
li:last-child { flex:0 }
li:not(:last-child)::after { content:""; height:1px; background:rgb(var(--line)); flex:1; margin-inline-end:8px }
li button { display:flex; align-items:center; gap:7px; color:inherit }
li b { width:26px; height:26px; display:grid; place-items:center; border-radius:50%; background:rgb(var(--raised)); border:1px solid rgb(var(--line)) }
li[aria-current] { color:var(--accent); font-weight:600 }
li[aria-current] b { background:var(--accent); color:rgb(var(--contrast-inv)) }
h3 { font-weight:600; font-size:16px }
p,small { color:rgb(var(--ink-2)); font-size:13px; font-weight:400; margin-top:4px; line-height:1.55 }
.templates,.frequency { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; margin-top:18px }
.templates button { overflow:hidden; background:rgb(var(--raised)); border:1px solid rgb(var(--line)); border-radius:12px; text-align:start }
.templates img { width:100%; aspect-ratio:2.1; object-fit:cover }
.templates span,.frequency button { display:flex; align-items:center; gap:8px; padding:14px 12px; font-weight:600; font-size:14px }
.templates .iconify,.frequency .iconify { color:var(--accent); font-size:18px; flex:none }
.templates .iconify:last-child { margin-inline-start:auto; font-size:15px }
.templates button:hover,.frequency button[aria-pressed=true] { border-color:var(--accent); background:color-mix(in srgb,var(--accent) 10%,transparent) }
fieldset { display:grid; gap:16px; min-width:0 }
.frequency { margin-top:0; gap:6px }
.frequency button { justify-content:center; padding:10px 6px; border:1px solid rgb(var(--line)); border-radius:9px }
label,h4 { display:block; font-size:13px; font-weight:600 }
.input,h4 + div { margin-top:6px }
.input { width:100%; min-width:0; font-weight:400; font-size:14px }
.links { color:var(--accent) }
.links button { font-size:17px }
.sample { padding:16px; border-radius:12px; border:1px solid rgb(var(--line)); background:rgb(var(--bg)/.5); overflow-wrap:anywhere }
.sample h4 { color:rgb(var(--ink-2)); margin-bottom:12px; font-weight:500; font-size:12px }
.sample b,.sample .prize { color:rgb(var(--leech)); font-size:13px }
.sample .prize { justify-content:start; margin-top:5px }
.progress { font-size:12px; margin-top:14px }
.progress span { flex:1; height:5px; background:rgb(var(--ink)/.12); border-radius:4px }
footer { border-top:1px solid rgb(var(--line)); padding-top:16px }
[role=alert] { color:rgb(var(--leech)) }
@container (max-width:430px) {
  ol { gap:8px; font-size:12px }
  li { flex:1; justify-content:center; text-align:center }
  li:last-child { flex:1 }
  li:not(:last-child)::after { display:none }
  li button { flex-direction:column; gap:5px }
  .templates { gap:8px }
  .templates span { font-size:12px; padding:9px; gap:5px }
  .templates .iconify:last-child { display:none }
  footer { flex-wrap:wrap }
}
</style>
