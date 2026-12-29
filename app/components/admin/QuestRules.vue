<template>
  <form @submit.prevent="emit('save', form)">
    <fieldset class="card" :disabled="busy">
      <h2><Icon name="ph:sliders-horizontal" />{{ t('quests.builder.rules') }}</h2>
      <label>{{ t('quests.mode') }}
        <select v-model="form.mode" class="input">
          <option value="full">{{ t('quests.modeFull') }}</option>
          <option value="trophies_only">{{ t('quests.modeTrophiesOnly') }}</option>
          <option value="off">{{ t('quests.modeOff') }}</option>
        </select>
      </label>
      <p v-if="form.mode !== 'full'">{{ t(form.mode === 'off' ? 'quests.builder.off' : 'quests.builder.only') }}</p>
      <label class="auto"><ToggleSwitch v-model="form.autoClaim" :aria-label="t('quests.autoClaim')" />{{ t('quests.autoClaim') }}</label>
      <hr />
      <h2><Icon name="ph:fire-duotone" />{{ t('quests.seedStreak') }}</h2>
      <p>{{ t('quests.builder.streakHelp') }}</p>
      <AdminQuestDuration v-model="form.thresholdSeconds" :max="86400" />
      <p v-if="form.thresholdSeconds > 86400" role="alert">{{ t('quests.builder.max', { n: duration(86400, locale) }) }}</p>
      <button class="btn btn-primary" :disabled="busy || form.thresholdSeconds > 86400">{{ t('common.saveChanges') }}</button>
    </fieldset>
    <fieldset class="card" :disabled="busy">
      <h2><Icon name="ph:steps-duotone" />{{ t('quests.builder.milestones') }}</h2>
      <p>{{ t('quests.builder.once') }}</p>
      <div v-for="step in form.ladder" :key="step.days" class="step">
        <strong>{{ t('quests.days', { count: step.days },step.days) }}</strong>
        <label>{{ unitName || t('quests.milestonePoints') }}
          <input v-model.number="step.rewardPoints" class="input" type="number" min="0" required :max="STREAK_MILESTONE_REWARD_POINTS_MAX" />
        </label>
        <label>{{ t('tokens.name') }}
          <input v-model.number="step.rewardTokens" class="input" type="number" min="0" step="1" required :max="MILESTONE_REWARD_TOKENS_MAX" />
        </label>
        <label>{{ t('quests.builder.prize') }}
          <select v-model="step.trophyId" class="input">
            <option :value="null">{{ t('quests.noTrophy') }}</option>
            <option v-for="item in ordered" :key="item.id" :value="item.id" :disabled="!item.enabled || (taken.has(item.id) && step.trophyId !== item.id)">
              {{ item.label }} {{ !item.enabled ? ' · ' + t('common.disabled') : taken.has(item.id) && step.trophyId !== item.id ? ' · ' + t('quests.builder.used') : '' }}
            </option>
          </select>
        </label>
      </div>
      <NuxtLink to="/admin/trophies?new=quest" target="_blank">{{ t('quests.builder.newPrize') }} ↗</NuxtLink>
      <button class="btn btn-primary" :disabled="busy || form.thresholdSeconds > 86400">{{ t('common.saveChanges') }}</button>
    </fieldset>
  </form>
</template>

<script setup lang="ts">
import { STREAK_MILESTONE_REWARD_POINTS_MAX } from '~~/shared/utils/quests';
import { MILESTONE_REWARD_TOKENS_MAX } from '~~/shared/utils/freeleechTokens';
import { takenTrophies, type QuestRules, type AdminQuest, type QuestPrize } from '~/utils/questAdmin';
import { duration } from '~/utils/questDisplay';
const route = useRoute();
const props = defineProps<{ settings: QuestRules; rows: AdminQuest[]; prizes: QuestPrize[]; busy: boolean }>();
const emit = defineEmits<{ save: [rules: QuestRules] }>();
const { t, locale } = useI18n();
const { unitName } = useBonusUnit();
const copy = () => ({ ...props.settings, ladder: props.settings.ladder.map(step => ({ ...step })) });
const form = ref(copy());
watch(() => props.settings, () => { form.value = copy(); });
const ordered = computed(() => props.prizes.slice().sort((a,b) => Number(b.id === route.query.reward) - Number(a.id === route.query.reward)));
const taken = computed(() => takenTrophies(props.rows, form.value.ladder));
</script>

<style scoped>
form { display:grid; grid-template-columns:2fr 3fr; align-items:start; gap:20px }
fieldset { min-width:0; border-radius:16px; padding:var(--pad); display:grid; gap:16px }
h2,.auto { display:flex; align-items:center; gap:10px }
h2 { font-size:18px; font-weight:600 }
.iconify,a { color:var(--accent) }
hr { border-color:rgb(var(--line)) }
p,.step label,a { font-size:13px; color:rgb(var(--ink-2)) }
a { color:var(--accent) }
.step { display:grid; grid-template-columns:1fr 1fr 1fr 2fr; align-items:center; gap:14px; padding-top:10px; border-top:1px solid rgb(var(--line)) }
label { min-width:0 }
.input { display:block; width:100%; margin-top:5px; font-size:14px; color:rgb(var(--ink)) }
button.btn { justify-self:start }
@container (max-width:970px) { form { grid-template-columns:minmax(0,1fr) } }
@container (max-width:540px) { .step { grid-template-columns:1fr 1fr } strong,.step label:last-child { grid-column:1/-1 } }
</style>
