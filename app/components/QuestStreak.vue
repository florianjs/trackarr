<template>
  <div class="streak">
    <div class="panorama" :class="[kind, { lightSolid: kind === 'solid' && darkInk(background) }]" :style="style">
      <div class="summary">
        <h3><Icon name="ph:fire-fill" />{{ t('quests.seedStreak') }}</h3>
        <div class="score">
          <strong>{{ days(state.streak.current) }}</strong>
          <span :title="t('quests.bestStreak')"><Icon name="ph:trophy-duotone" />{{ t('quests.record', { count: state.streak.longest }) }}</span>
        </div>
        <template v-if="state.next">
          <div class="milestone">
            <span>{{ t('quests.next', { days: state.next.days }) }}</span>
            <span v-if="state.next.effectivePoints">+{{ bonusAmount(state.next.effectivePoints) }}</span>
          </div>
          <progress :value="state.streak.current" :max="state.next.days" :aria-label="t('quests.next', { days: state.next.days })" />
          <span v-if="state.next.effectiveTokens" class="prize"><Icon name="ph:ticket-fill" />{{ t('tokens.count', { n: state.next.effectiveTokens }) }}</span>
          <span v-if="state.next.effectiveTrophyId" class="prize"><Icon name="ph:trophy-fill" />{{ rewardName(state.next.effectiveTrophyId) }}</span>
        </template>
        <span v-else class="prize"><Icon name="ph:medal-fill" />{{ t('quests.allMilestones') }}</span>
      </div>
      <div class="week">
        <div class="week-title">
          <h3>{{ t('quests.thisWeek') }}</h3>
          <button v-if="!preview" class="customize" type="button" :aria-expanded="personalizing" :title="t('quests.wall.title')"
            :aria-label="t('quests.wall.title')" @click="personalizing = !personalizing; expanded = false">
            <Icon name="ph:palette" />
          </button>
          <button type="button" :aria-label="t('quests.history')" :title="t('quests.history')" :aria-expanded="expanded" :aria-controls="expanded ? 'seed-history' : undefined" @click="expanded = !expanded; personalizing = false">
            <Icon name="ph:clock-counter-clockwise" /><span class="history-label">{{ t('quests.history') }}</span>
            <Icon :name="expanded ? 'ph:caret-up-bold' : 'ph:caret-down-bold'" />
          </button>
        </div>
        <ol>
          <li v-for="day in state.week" :key="day.day" :class="{ today: day.isToday, done: day.day <= state.streak.today && day.qualified }"
            :aria-current="day.isToday ? 'date' : undefined" :title="detail(day)">
            <span class="sr-only">{{ detail(day) }}</span>
            <span aria-hidden="true">{{ weekday.format(date(day.day)) }}</span>
            <b aria-hidden="true">
              <Icon v-if="day.day <= state.streak.today && day.qualified" name="ph:check-bold" />
              <template v-else>{{ date(day.day).getUTCDate() }}</template>
            </b>
          </li>
        </ol>
        <p class="target" :class="{ met: state.streak.todayQualified }">
          <Icon :name="state.streak.todayQualified ? 'ph:check-circle-fill' : 'ph:hourglass-medium'" />
          {{ t('quests.today') }}
          <bdi>{{ duration(todaySeed, locale) }} / {{ duration(state.thresholdSeconds, locale) }}</bdi>
        </p>
      </div>
    </div>
    <div v-if="personalizing" class="history">
      <header>
        <h3>{{ t('quests.wall.title') }}</h3>
        <button type="button" class="btn btn-ghost" :disabled="!personal" @click="choose('')">
          <Icon name="ph:arrow-counter-clockwise" />{{ t('quests.wall.restore') }}
        </button>
      </header>
      <p>{{ t('quests.wall.hint') }}</p>
      <LazyQuestBackgroundPicker :model-value="background" @update:model-value="choose" />
    </div>
    <div v-if="expanded" id="seed-history" class="history">
      <header>
        <h3>{{ t('quests.historyTitle') }}</h3>
        <span>{{ t('quests.dailyTarget', { time: duration(state.thresholdSeconds, locale) }) }}</span>
      </header>
      <div class="days">
        <button v-for="day in state.days" :key="day.day" type="button" :class="{ qualified: day.qualified }"
          :aria-label="detail(day)" :title="detail(day)" :aria-pressed="selected.day === day.day" @click="selectedKey = day.day">
          {{ date(day.day).getUTCDate() }}
          <Icon v-if="day.qualified" name="ph:check-bold" />
        </button>
      </div>
      <p aria-live="polite">{{ detail(selected) }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { backdropKind, darkInk, questBackground, questImage } from '~~/shared/utils/questBackgrounds';
import { blockOptions } from '~~/shared/utils/homeOptions';
import type { QuestState } from '~~/server/utils/quests';
import { duration } from '~/utils/questDisplay';

const props = defineProps<{ state: QuestState; backdrop?: string; preview?: boolean; rewardName: (id: string) => string }>();
const { bonusAmount } = useBonusUnit();
const { t, locale } = useI18n();
const expanded = ref(false);
const personalizing = ref(false);
const personal = ref('');
const { user } = useUserSession();
const appearance = useAppearance();
const storageKey = computed(() => user.value?.id && !props.preview ? 'quests:background:' + user.value.id : '');
const background = computed(() => {
  const section = appearance.value.home.sections?.find(row => row.id === 'quests');
  const selected = personal.value || props.backdrop || blockOptions('quests', section?.options).questBackdrop;
  return selected === 'custom' && !appearance.value.home.questImage ? 'beacon' : selected;
});
const custom = computed(() => background.value === 'custom');
const kind = computed(() => custom.value ? 'epic' : backdropKind(background.value));
const image = computed(() => custom.value ? appearance.value.home.questImage : questImage(background.value));
const style = computed(() => ({
  background: questBackground(background.value),
  '--scene': image.value ? `url("${image.value}")` : 'none',
  '--focus': custom.value ? (appearance.value.home.questFocus ?? 50) + '%' : '50%',
}));

function readChoice() {
  personal.value = '';
  if (!storageKey.value) return;
  try {
    const value = localStorage.getItem(storageKey.value);
    if (value && value !== 'custom' && backdropKind(value)) personal.value = value;
  } catch { /* Browser storage disabled. */ }
}
onMounted(readChoice);
watch(storageKey, readChoice);
function choose(value: string) {
  personal.value = value;
  if (!storageKey.value) return;
  try {
    if (value) localStorage.setItem(storageKey.value, value);
    else localStorage.removeItem(storageKey.value);
  } catch { /* Keep the choice for this view. */ }
}

const selectedKey = ref('');
const selected = computed(() => props.state.days.find(day => day.day === selectedKey.value) ?? props.state.days.at(-1)!);
const todaySeed = computed(() => props.state.week.find(day => day.isToday)?.seedSeconds ?? 0);
const days = (count: number) => t('quests.days', { count }, count);
const date = (key: string) => new Date(key + 'T00:00:00Z');
const weekday = computed(() => new Intl.DateTimeFormat(locale.value, { weekday: 'short', timeZone: 'UTC' }));
const calendar = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'full', timeZone: 'UTC' }));
function detail(day: QuestState['days'][number]) {
  const name = calendar.value.format(date(day.day));
  if (day.day > props.state.streak.today) return name;
  return [name, duration(day.seedSeconds, locale.value), t(day.qualified ? 'quests.met' : 'quests.unmet')].join(' · ');
}
</script>

<style scoped>
.streak { border-radius:var(--room-radius,14px); background:rgb(var(--surface)); overflow:hidden }
.panorama {
  color:#f8f7ff; background:#191c3b; position:relative; isolation:isolate; display:grid;
  grid-template-columns:31% 37%; justify-content:space-between; align-items:center;
  gap:20px; padding:24px clamp(20px,3cqi,42px); min-height:204px; overflow-wrap:anywhere;
}
.scene::before {
  content:""; position:absolute; inset:0 auto 0 47%; width:min(54%,560px); transform:translateX(-50%); z-index:-1;
  background:var(--scene) center bottom / cover no-repeat;
  mask-image:linear-gradient(90deg,transparent 6%,black 36% 61%,transparent 94%);
}
.scene:dir(rtl)::before { left:auto; right:47%; transform:translateX(50%) scaleX(-1) }
h3,.score,.score span,.milestone,.prize,.week-title,.week button,.target,.history header { display:flex; align-items:center; gap:7px }
h3 { font:600 17px/1.3 var(--display,var(--font-heading)); letter-spacing:-.02em }
.summary h3 .iconify { font-size:23px; color:#ffb561 }
.score { flex-wrap:wrap; gap:5px 16px; margin:6px 0 20px }
.score strong { font:700 clamp(32px,4.2cqi,48px)/1.1 var(--display,var(--font-heading)); letter-spacing:-.045em }
.score span,.week button,.milestone,.target { font-size:13px; color:#dfdff8; line-height:1.45 }
.score span .iconify,.prize,.milestone span + span { color:#ffd38c }
.score span .iconify { font-size:17px }
.milestone,.week-title,.history header { justify-content:space-between; flex-wrap:wrap }
.milestone span + span { font-weight:600 }
progress { appearance:none; border:none; display:block; margin-top:8px; width:100%; height:6px; border-radius:6px; overflow:hidden; background:#ffffff26; color:#ffb561 }
progress::-webkit-progress-bar { background:transparent }
progress::-webkit-progress-value { background:currentColor; border-radius:6px }
progress::-moz-progress-bar { background:currentColor }
.prize { margin-top:6px; font-size:13px }
.week button { border-radius:6px; padding:6px; margin-inline-end:-6px }
.week button:hover,.week button[aria-expanded=true] { color:white; background:#ffffff16 }
.week button .iconify:first-child,.target .iconify { font-size:17px }
ol { display:grid; grid-template-columns:repeat(7,1fr); margin:14px -4px 19px }
li { display:grid; justify-items:center; color:#c5c6e4; font-size:12px; line-height:1.4; gap:8px }
li span[aria-hidden] { text-transform:capitalize }
li b { width:clamp(27px,3.55cqi,36px); aspect-ratio:1; display:grid; place-items:center; background:#ffffff0d; border:1px solid #ffffff36; border-radius:50%; font-weight:500; font-size:13px }
li.done b { background:#98efd6; color:#163738; font-size:17px; border:none }
li.today { color:white; font-weight:600 }
li.today b { outline:2px solid white; outline-offset:3px }
.target { flex-wrap:wrap }
.target .iconify { color:#ffd38c }
.target.met .iconify { color:#98efd6 }
.target bdi { font-weight:600; color:white; margin-inline-start:auto }
.history { padding:var(--inset); border:1px solid rgb(var(--line)); border-top:0; border-radius:0 0 var(--room-radius,14px) var(--room-radius,14px) }
.history header span,.history p { font-size:13px; color:rgb(var(--ink-2)) }
.days { display:grid; grid-template-columns:repeat(14,1fr); gap:5px; margin:14px 0 }
.days button { display:flex; align-items:center; justify-content:center; gap:2px; min-height:34px; font-size:12px; border-radius:5px; background:rgb(var(--raised)) }
.days .qualified { color:color-mix(in srgb,rgb(var(--seed)) 55%,rgb(var(--ink))); background:rgb(var(--seed)/.17) }
.days button:is(:hover,[aria-pressed=true]) { outline:1px solid currentColor }
@container (max-width:760px) {
  .panorama { grid-template-columns:1fr; gap:0; padding:0 }
  .scene::before { inset:0 auto auto 75%; width:442px; height:180px; mask-image:linear-gradient(90deg,transparent 7%,black 41% 84%,transparent) }
  .scene:dir(rtl)::before { right:75% }
  .summary { min-height:180px; display:flex; flex-direction:column; justify-content:center; padding:20px; width:56% }
  .week { padding:15px 20px 20px; background:transparent; border-top:1px solid #ffffff21 }
  .score { margin-bottom:12px }
  li b { width:clamp(26px,8cqi,36px) }
  .days { grid-template-columns:repeat(7,1fr) }
}
@container (max-width:560px) {
  .scene::before { left:79%; mask-image:linear-gradient(90deg,transparent 18%,#0004 36%,black 48%) }
  .scene:dir(rtl)::before { left:auto; right:79% }
  .summary { width:60%; padding-inline-end:0 }
  .milestone { justify-content:start; gap:3px 9px }
  .summary h3 { font-size:15px }
  .week { padding-inline:16px }
  .score { gap:3px 12px; flex-direction:column; align-items:start }
  li { font-size:11px }
  .milestone { font-size:12px }
  .days { gap:4px }
}
.week .customize { margin-inline-start:auto; margin-inline-end:0 }
.week button:focus-visible { outline:2px solid currentColor }
.panorama:not(.scene,.epic) { grid-template-columns:41% 46% }
.glass { padding:16px; border:1px solid #fff4; border-radius:inherit; align-items:stretch }
.glass .summary,.glass .week { padding:18px 24px; border-radius:16px; border:1px solid #ffffff50; background:#0a102b99; backdrop-filter:blur(16px) saturate(135%); box-shadow:inset 0 1px #ffffff25,0 6px 16px #0e0e261a }
.glass .summary { display:flex; flex-direction:column; justify-content:center }
.solid { color:white; --check:#98efd6; --check-ink:#102627 }
.solid.lightSolid { color:black; --check:#102627; --check-ink:white }
.solid :is(h3 .iconify,.score span,.score span .iconify,.week button,.milestone,.milestone span + span,.target,.target .iconify,.prize,li,.target bdi) { color:inherit }
.solid li.done b { background:var(--check); color:var(--check-ink) }
.solid li:not(.done) b { border-color:currentColor; background:none }
.solid li.today b { outline-color:currentColor }
.solid li.today.done b { outline-color:white }
.solid.lightSolid li.today.done b { outline-color:black }
.solid progress,.solid .week button:hover { color:inherit; background:color-mix(in srgb,currentColor 17%,transparent) }
@container (max-width:760px) {
  .panorama:not(.scene,.epic) { grid-template-columns:1fr }
  .panorama:not(.scene,.epic) .summary { width:100%; min-height:auto; padding:18px 20px }
  .glass { padding:10px; gap:10px }
  .glass .week { padding:12px }
}
.glass::before,.glass::after {
  content:""; position:absolute; z-index:-1; display:block; border:1px solid #fff6;
  background:radial-gradient(ellipse at 29% 21%,#fff9,transparent 28%),linear-gradient(145deg,#fff3,#ffffff03 60%,#fff3);
  border-radius:50%; box-shadow:inset -6px -9px 16px #25003b28,inset 3px 4px 12px #fff3,0 8px 26px #18063030;
  mask-image:none;
}
.glass::before { width:clamp(120px,13cqi,190px); aspect-ratio:1; inset:50% auto auto 48%; transform:translate(-50%,-50%) }
.glass::after { width:clamp(40px,4cqi,62px); aspect-ratio:1; inset:10% auto auto 51% }
.glass:dir(rtl)::before { left:auto; right:48%; transform:translate(50%,-50%) }
.glass:dir(rtl)::after { left:auto; right:51% }
@container (min-width:761px) and (max-width:1100px) {
  .scene::before { mask-image:linear-gradient(90deg,transparent 18%,#0003 26%,black 39% 61%,#0003 74%,transparent 82%) }
}
@container (max-width:760px) {
  .glass::before { inset:12% 6% auto auto; transform:none }
  .glass::after { inset:auto auto 15% 12% }
}
@container (max-width:345px) {
  .week-title .history-label { display:none }
  .week-title button { min-height:34px }
  .week-title button:last-child { gap:3px }
}
.epic { overflow:hidden; text-shadow:0 1px 5px #0009 }
.epic::before,.epic::after { content:""; position:absolute; pointer-events:none; background:var(--scene) var(--focus) var(--focus) / cover no-repeat }
.epic::before { z-index:-2; inset:-12px; opacity:.28; filter:blur(8px) }
.epic::after {
  z-index:-1; inset:0 auto 0 47%; width:min(64%,564px); transform:translateX(-50%);
  mask-image:linear-gradient(90deg,transparent 4%,#0003 25%,black 40% 60%,#0003 75%,transparent 96%);
}
.epic:dir(rtl)::after { left:auto; right:47%; transform:translateX(50%) }
.epic li.done b { text-shadow:none }
@container (max-width:760px) {
  .epic::after { left:76%; width:440px; height:180px; mask-image:linear-gradient(90deg,transparent 16%,#0003 33%,black 49% 80%,transparent) }
  .epic:dir(rtl)::after { right:76%; transform:translateX(50%) scaleX(-1) }
  .epic .week { background:#05091866 }
}
@container (max-width:460px) {
  .epic::after { width:360px; left:78%; mask-image:linear-gradient(90deg,transparent 19%,#0002 32%,black 48%) }
  .epic:dir(rtl)::after { right:78% }
}
</style>
