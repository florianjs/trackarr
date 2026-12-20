<template>
  <form class="card filters" @submit.prevent="submit">
    <button type="submit" value="apply" hidden />
    <div class="fields">
      <fieldset v-for="range in ranges" :key="range.min">
        <legend>{{ t(range.label) }}</legend>
        <div class="pair">
          <input v-for="key in [range.min, range.max]" :key="key" class="input" type="number" :name="key"
            v-model="draft[key]" :placeholder="t(key === range.min ? 'torrents.list.min' : 'torrents.list.max')"
            :aria-label="t(range.label) + ' · ' + t(key === range.min ? 'torrents.list.min' : 'torrents.list.max')"
            :step="['minSize','minAge'].includes(range.min) ? 'any' : 1"
            :min="key === range.max ? draft[range.min] || 0 : 0"
            :max="range.min === 'minAge' ? 36500 : 2 ** 32" />
        </div>
      </fieldset>
      <label>{{ t('torrents.list.uploader') }}
        <input v-model.trim="draft.uploader" name="uploader" class="input w-full" maxlength="100" />
      </label>
    </div>
    <div class="actions">
      <input v-model.trim="name" class="input" :aria-label="t('torrents.list.preset')"
        :placeholder="t('torrents.list.preset')" maxlength="50" />
      <button type="submit" class="btn btn-secondary" value="save"
        :disabled="!name || busy || status !== 'success' || (presets?.length === 30 && !exists)">
        <Icon name="ph:bookmark-simple" />{{ t('common.save') }}
      </button>
      <button type="button" class="btn btn-ghost ms-auto" @click="reset">{{ t('torrents.list.resetFilters') }}</button>
      <button type="submit" class="btn btn-primary" value="apply">{{ t('torrents.list.apply') }}</button>
    </div>
    <div v-if="presets?.length" class="saved">
      {{ t('torrents.list.saved') }}
      <div v-for="preset in presets" :key="preset.name" class="chip">
        <button type="button" @click="apply(preset.query)">{{ preset.name }}</button>
        <button type="button" :aria-label="t('common.delete') + ' ' + preset.name" :disabled="busy"
          @click="persist(presets.filter(item => item.name !== preset.name))"><Icon name="ph:x" /></button>
      </div>
    </div>
    <button v-if="status === 'error'" type="button" class="btn btn-ghost" @click="refresh()">{{ t('torrents.list.retry') }}</button>
  </form>
</template>

<script setup lang="ts">
import { advancedKeys, ranges, type CatalogPreset } from '~~/shared/utils/catalogFilters';

const props = defineProps<{ current: Record<string, string> }>();
const emit = defineEmits<{ apply: [query: Record<string, string>]; reset: [] }>();
const { t } = useI18n();
const notifications = useNotificationStore();
const { data: presets, status, refresh } = useFetch<CatalogPreset[]>('/api/catalog-filters', { key: 'catalog-presets' });
const name = ref('');
const busy = ref(false);
const exists = computed(() => presets.value?.some(item => item.name === name.value));
const draft = ref<Record<string, string | number>>({});
function sync() {
  draft.value = Object.fromEntries(advancedKeys.map(key => [key, props.current[key] ?? '']));
}
watch(() => advancedKeys.map(key => props.current[key] ?? '').join('|'), sync, { immediate: true });
function reset() {
  draft.value = {};
  name.value = '';
  emit('reset');
}
function apply(query: Record<string, string>) {
  draft.value = { ...query };
  emit('apply', query);
}
async function submit(event: SubmitEvent) {
  const values = { ...props.current };
  for (const key of advancedKeys) values[key] = String(draft.value[key] ?? '');
  const query = Object.fromEntries(Object.entries(values).filter(([, value]) => value));
  if ((event.submitter as HTMLButtonElement)?.value === 'save' && name.value) {
    const next = [...(presets.value ?? []).filter(item => item.name !== name.value), { name: name.value, query }];
    if (!await persist(next)) return;
    name.value = '';
  }
  apply(query);
}
async function persist(next: CatalogPreset[]) {
  busy.value = true;
  try {
    presets.value = await $fetch('/api/catalog-filters', { method: 'PUT', body: next });
    notifyTrophyProgress();
    return true;
  } catch {
    notifications.error(t('torrents.list.failed'));
    return false;
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.filters { padding:18px; margin:-6px 0 22px; color:rgb(var(--ink-2)); font-size:13px }
.fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(204px,100%),1fr)); gap:14px }
fieldset,label,.input { min-width:0 }
.pair,.actions,.saved,.chip { display:flex; align-items:center; gap:8px }
.pair,label input { margin-top:7px }
.input,.btn { font-size:13px; height:36px }
.pair input { width:100%; padding-inline:9px }
.actions,.saved { flex-wrap:wrap; margin-top:16px }
.saved { border-top:1px solid rgb(var(--line)); padding-top:14px }
.chip { gap:0; border-radius:20px; color:var(--tone); background:color-mix(in srgb,var(--tone) 10%,transparent) }
.chip button { padding:6px 10px; overflow-wrap:anywhere }
.chip button:hover { color:rgb(var(--ink)) }
.chip button:last-child { display:grid; place-items:center; padding-inline-start:2px }
@container catalogue (max-width:680px) {
  .filters { padding:12px }
  .actions .input { flex:1 1 43% }
  .actions .btn { padding-inline:9px }
}
</style>
