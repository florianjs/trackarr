<template>
  <section class="card poll">
    <div class="flex items-center justify-between gap-2 text-sm text-text-secondary">
      <strong class="flex items-center gap-2"><Icon name="ph:chart-bar-horizontal" />{{ t('plugins.polls') }}</strong>
      <span>{{ t('plugins.votes', { n: total }) }}</span>
    </div>
    <h2 class="my-4 text-xl font-semibold">{{ config.question }}</h2>
    <fieldset :disabled="preview || busy || voted">
      <legend class="sr-only">{{ config.question }}</legend>
      <label v-for="(answer,i) in config.choices" :key="i" :class="{ picked: voted ? results?.mine === i : choice === i, voted }">
        <span v-if="voted" class="fill" :style="{ width: percent(i) + '%' }"></span>
        <input v-if="!voted" v-model="choice" type="radio" :value="i" />
        <span class="grow">{{ answer }}</span>
        <Icon v-if="results?.mine === i" name="ph:check-circle-fill" class="shrink-0" />
        <b v-if="voted">{{ percent(i) }}%</b>
      </label>
    </fieldset>
    <div class="flex flex-wrap items-center justify-between gap-2 mt-4">
      <span class="text-sm text-text-secondary" role="status">{{ t(voted ? 'plugins.voted' : 'plugins.once') }}</span>
      <button v-if="!voted" type="button" class="btn btn-primary" :disabled="preview || busy || choice === null" @click="submit">
        {{ t(busy ? 'common.saving' : 'plugins.vote') }}
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { PluginConfig, PollResults } from '~~/shared/utils/sitePlugins';
const props = defineProps<{
  config: Extract<PluginConfig, { id: 'polls' }>;
  results?: PollResults;
  preview?: boolean;
  busy?: boolean;
}>();
const emit = defineEmits<{ vote: [choice: number] }>();
const { t } = useI18n();
const choice = ref<number | null>(null);
const voted = computed(() => props.results?.mine != null);
const total = computed(() => props.results?.counts.reduce((sum,n) => sum + n, 0) ?? 0);
const percent = (i: number) => total.value ? Math.round((props.results?.counts[i] ?? 0) * 100 / total.value) : 0;
function submit() {
  if (!props.preview && !props.busy && !voted.value && choice.value != null) emit('vote', choice.value);
}
</script>

<style scoped>
.poll { padding:clamp(16px,3vw,26px); overflow-wrap:anywhere; --tone:var(--site-tone,rgb(var(--free))) }
fieldset { display:grid; gap:9px; min-width:0 }
label { position:relative; isolation:isolate; display:flex; align-items:center; gap:12px; min-height:46px; padding:10px 14px; border:1px solid rgb(var(--line)); border-radius:10px; overflow:hidden }
fieldset:enabled label { cursor:pointer }
fieldset:enabled label:hover,.picked,label:focus-within { border-color:var(--tone); color:var(--tone) }
input { accent-color:var(--tone); width:17px; height:17px; flex:none }
.fill { position:absolute; inset-block:0; inset-inline-start:0; background:rgb(var(--ink)/.065); z-index:-1 }
.picked .fill,.picked:not(.voted) { background:color-mix(in srgb,var(--tone) 15%,transparent) }
b { font-variant-numeric:tabular-nums }
</style>
