<template>
  <section class="preview" :aria-label="t('federation.preview')">
    <div class="top">
      <h4><Icon name="ph:binoculars" />{{ t('federation.preview') }}</h4>
      <button v-if="scope.candidates || (policy && selected.length)" type="button" class="btn btn-secondary" :disabled="loading || disabled" @click="inspect">
        <Icon :name="loading ? 'ph:hourglass' : 'ph:magnifying-glass'" />
        {{ t(next ? 'federation.moreChecks' : 'federation.inspect') }}
      </button>
    </div>
    <dl aria-live="polite">
      <div v-for="field in fields" :key="field">
        <dt>{{ t('federation.' + field) }}</dt>
        <dd>{{ field === 'bytes' ? volume(scope.bytes) : scope[field].toLocaleString(locale) }}</dd>
      </div>
    </dl>
    <p v-if="scope.added || scope.removed">{{ t('federation.changes', {
      added: scope.added.toLocaleString(locale), removed: scope.removed.toLocaleString(locale),
    }) }}</p>
    <p>{{ t('federation.estimate') }}</p>
    <p v-if="plan.bytes" class="plan">{{ t('federation.plan', {
      space:volume(plan.bytes), minutes:plan.minutes < 1 ? '< ' + (1).toLocaleString(locale) : plan.minutes.toLocaleString(locale),
    }) }}</p>
    <p v-if="drift" role="status">{{ t('federation.drift', {
      missing:drift.missing.toLocaleString(locale), stale:drift.stale.toLocaleString(locale),
    }) }}</p>
    <p v-if="selected.length" class="disclosure">{{ t('federation.hashVisibility') }}</p>
    <p v-if="failed" role="alert">{{ t('common.error') }}</p>
    <div v-if="report" class="checks" role="status">
      <strong>{{ t(next ? 'federation.partial' : 'federation.complete', { n: checked.toLocaleString(locale) }) }}</strong>
      <div v-for="row in report" :key="row.category" class="result">
        <b>{{ names.get(row.category) }}</b>
        <span>{{ t('federation.validCopies') }} · {{ row.valid.toLocaleString(locale) }} · {{ volume(row.bytes) }}</span>
        <span v-if="row.incompatible" class="warning">{{ t('federation.incompatible') }} · {{ row.incompatible.toLocaleString(locale) }}</span>
        <span v-if="row.sensitive" class="warning">{{ t('federation.sensitive') }} · {{ row.sensitive.toLocaleString(locale) }}</span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { mergeChecks, previewSelection, transferPlan, type OfferCategory, type CheckedCategory } from '~~/shared/utils/federationPreview';

const props = defineProps<{
  policy?: {id:string; generation:string};
  categories: OfferCategory[];
  saved: string[];
  selected: string[];
  disabled: boolean;
}>();
const { t, locale } = useI18n();
const fields = ['candidates','bytes','excluded','incomplete'] as const;
const scope = computed(() => previewSelection(props.categories,props.saved,props.selected));
const names = computed(() => new Map(props.categories.map(row => [row.id,row.name])));
const report = ref<CheckedCategory[] | null>(null);
const drift = ref<{missing:number; stale:number} | null>(null);
const checked = computed(() => report.value?.reduce((n,r) => n + r.valid + r.incompatible + r.sensitive,0) ?? 0);
const loading = ref(false);
const failed = ref(false);
const next = ref<string | null>(null);
const plan = computed(() => {
  if (!report.value || next.value || checked.value !== scope.value.candidates) {
    return transferPlan(scope.value.candidates,scope.value.bytes);
  }
  return transferPlan(report.value.reduce((n,r)=>n+r.valid,0), report.value.reduce((n,r)=>n+r.bytes,0));
});
let pending: AbortController | undefined;

function volume(bytes: number) {
  const units = ['byte','kilobyte','megabyte','gigabyte','terabyte','petabyte'];
  let i = 0;
  while (bytes >= 1000 && i < units.length - 1) { bytes /= 1000; i++; }
  return bytes.toLocaleString(locale.value, { style:'unit',unit:units[i],maximumFractionDigits:1 });
}

function clear() {
  pending?.abort();
  pending = undefined;
  report.value = null;
  drift.value = null;
  next.value = null;
  loading.value = false;
  failed.value = false;
}
watch([() => props.policy?.generation, () => props.categories, () => [...props.selected]],clear);
onBeforeUnmount(clear);

async function inspect() {
  if (loading.value || props.disabled) return;
  const controller = new AbortController();
  pending = controller;
  loading.value = true;
  failed.value = false;
  try {
    const page = await $fetch('/api/admin/federation/preview', {
      method:'POST', body:{ categories:props.selected, after:next.value ?? '', policy:props.policy }, signal:controller.signal,
    });
    if (pending !== controller) return;
    if (!next.value) drift.value = page.drift;
    report.value = mergeChecks(next.value ? report.value ?? [] : [],page.results);
    next.value = page.next;
  } catch {
    if (!controller.signal.aborted) failed.value = true;
  } finally {
    if (pending === controller) loading.value = false;
  }
}
</script>

<style scoped>
.preview { margin-top:18px; padding:16px; border:1px solid rgb(var(--line)); background:rgb(var(--bg)); border-radius:12px; }
.top, h4, .result { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.top { justify-content:space-between; }
.preview .plan { color:rgb(var(--ink)); font-weight:500; }
h4, strong, b { font-weight:600; }
h4 .iconify { font-size:20px; color:var(--tone); }
dl { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr)); gap:14px; margin:14px 0; }
dl div { display:flex; flex-direction:column; justify-content:space-between; }
dt, p { font-size:13px; color:rgb(var(--ink-2)); }
dd { font-size:21px; font-weight:600; font-variant-numeric:tabular-nums; }
p { line-height:1.55; margin:5px 0 0; }
.checks { margin-top:12px; padding-top:12px; border-top:1px solid rgb(var(--line)); font-size:13px; }
.result { margin-top:10px; gap:4px 16px; overflow-wrap:anywhere; }
.disclosure { color:inherit; font-weight:500; }
.warning, [role=alert] { color:rgb(var(--danger)); }
@container (max-width:560px) {
  dl { grid-template-columns:1fr 1fr; }
  dt, dd, .btn { overflow-wrap:anywhere; }
  .btn { white-space:normal; height:auto; }
}
</style>
