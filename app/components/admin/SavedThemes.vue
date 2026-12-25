<template>
  <section class="library" :aria-busy="busy">
    <h2><Icon name="ph:bookmarks" />{{ t('appearance.myTemplates.title') }}<small v-if="items.length">{{ items.length }}</small></h2>
    <p>{{ t('appearance.myTemplates.hint') }}</p>
    <form @submit.prevent="submit">
      <input ref="field" v-model="name" :readonly="busy" class="input" type="text" :maxlength="MAX_THEME_NAME"
        :aria-label="t('appearance.myTemplates.name')" :placeholder="t('appearance.myTemplates.name')" required />
      <button class="btn btn-primary" type="submit" :disabled="busy || !name.trim()">
        <Icon :name="editing ? 'ph:check' : 'ph:floppy-disk'" />{{ t(editing ? 'appearance.myTemplates.rename' : 'common.save') }}
      </button>
      <button v-if="editing" type="button" class="btn btn-ghost" :aria-label="t('common.cancel')" @click="reset"><Icon name="ph:x" /></button>
    </form>
    <p v-if="failed" role="alert">{{ t('appearance.myTemplates.failed') }}
      <button type="button" class="underline" @click="load">{{ t('common.refresh') }}</button>
    </p>
    <p v-if="error" role="alert">{{ error }}</p>
    <ul v-if="items.length">
      <li v-for="item in items" :key="item.id">
        <div class="row">
          <button type="button" class="apply" :aria-label="t('appearance.myTemplates.apply') + ' · ' + item.name"
            :disabled="busy" @click="emit('apply', item.file)">
            <span class="swatch" aria-hidden="true" :style="{ background: swatches.get(item.id) }"></span>
            <strong>{{ item.name }}</strong>
            <span class="action">{{ t('appearance.myTemplates.apply') }}</span>
          </button>
          <button type="button" class="btn btn-ghost" :aria-expanded="expanded === item.id"
            :aria-label="t('common.actions') + ' · ' + item.name" @click="expanded = expanded === item.id ? '' : item.id">
            <Icon name="ph:dots-three-bold" />
          </button>
        </div>
        <div v-if="expanded === item.id" class="actions">
          <button type="button" :disabled="busy" @click="rename(item)"><Icon name="ph:pencil-simple" />{{ t('appearance.myTemplates.rename') }}</button>
          <button type="button" @click="emit('download', item.file, item.name)"><Icon name="ph:download-simple" />{{ t('appearance.themeFile.export') }}</button>
          <button type="button" :disabled="busy" @click="confirmChange(item, 'update')"><Icon name="ph:arrows-clockwise" />{{ t('appearance.myTemplates.update') }}</button>
          <button type="button" :disabled="busy" class="remove" @click="confirmChange(item, 'delete')"><Icon name="ph:trash" />{{ t('common.delete') }}</button>
        </div>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { DEFAULT_APPEARANCE, resolvePalettes, type Appearance } from '~~/shared/utils/appearance';
import { applyThemeFile, themeFile } from '~~/shared/utils/themeFile';
import { MAX_SAVED_THEMES, MAX_THEME_NAME, type SavedTheme, type ThemeChange } from '~~/shared/utils/savedThemes';
import { useNotificationStore } from '~/stores/notifications';

const props = defineProps<{ appearance: Appearance }>();
const emit = defineEmits<{ apply: [file: string]; download: [file: string, name: string] }>();
const { t } = useI18n();
const notifications = useNotificationStore();
const endpoint = '/api/admin/appearance/templates';
const items = ref<SavedTheme[]>([]);
const field = ref<HTMLInputElement>();
const name = ref('');
const editing = ref('');
const expanded = ref('');
const busy = ref(false);
const failed = ref(false);
const error = ref('');
const swatches = computed(() => new Map(items.value.map(item => {
  const look = applyThemeFile(DEFAULT_APPEARANCE, item.file) ?? DEFAULT_APPEARANCE;
  const { bg, free, seed } = resolvePalettes(look).dark;
  return [item.id, `linear-gradient(115deg,${bg} 36%,${free} 36% 68%,${seed} 68%)`];
})));

async function load() {
  busy.value = true;
  try {
    items.value = await $fetch<SavedTheme[]>(endpoint);
    failed.value = false;
  } catch { failed.value = true; }
  finally { busy.value = false; }
}
onMounted(load);

function reset() {
  editing.value = name.value = error.value = '';
}
function rename(item: SavedTheme) {
  reset();
  editing.value = item.id;
  name.value = item.name;
  expanded.value = '';
  field.value?.focus();
  field.value?.select();
}
function submit() {
  if (!name.value.trim()) return;
  return change(editing.value
    ? { action: 'rename', id: editing.value, name: name.value.trim() }
    : { action: 'create', name: name.value.trim(), file: themeFile(props.appearance) });
}
async function confirmChange(item: SavedTheme, action: 'update' | 'delete') {
  const label = action === 'update' ? 'replace' : 'remove';
  if (!await requestConfirmation(t('appearance.myTemplates.' + label, { name: item.name }))) return;
  await change(action === 'update' ? { action, id: item.id, file: themeFile(props.appearance) } : { action, id: item.id });
}
async function change(body: ThemeChange) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    items.value = await $fetch<SavedTheme[]>(endpoint, { method: 'POST', body });
    failed.value = false;
    expanded.value = '';
    if (body.action === 'create' || body.action === 'rename' || editing.value === body.id) reset();
    notifications.success(t('common.saved'));
  } catch (e) {
    const reason = (e as { data?: { data?: { reason?: string } } }).data?.data?.reason;
    error.value = reason === 'duplicate' ? t('appearance.myTemplates.duplicate')
      : reason === 'full' ? t('appearance.myTemplates.full', { count: MAX_SAVED_THEMES }) : t('appearance.saveFailed');
    if (reason === 'missing') await load();
  } finally { busy.value = false; }
}
</script>

<style scoped>
h2,form,.row,.apply,.actions button { display:flex; align-items:center; gap:8px }
h2 { font-size:16px; font-weight:600 }
small { color:rgb(var(--ink-2)); margin-inline-start:auto; font-variant-numeric:tabular-nums }
p { font-size:13px; color:rgb(var(--ink-2)); margin:6px 0 12px }
form { flex-wrap:wrap }
.input { flex:1 1 124px; min-width:0; font-size:13px; height:36px }
.btn { padding-inline:10px; font-size:13px }
ul { margin-top:12px; max-height:310px; overflow:auto }
li { border-top:1px solid rgb(var(--line)); padding-block:4px }
.apply { flex:1; min-width:0; text-align:start; padding-block:6px; font-size:13px }
strong { flex:1; overflow-wrap:anywhere; font-weight:600 }
.swatch { width:32px; height:26px; border-radius:6px; border:1px solid #8884; flex:none }
.action { color:rgb(var(--free)); font-size:12px }
.actions { display:flex; flex-wrap:wrap; gap:4px; background:rgb(var(--raised)); padding:6px; border-radius:10px }
.actions button { font-size:12px; border-radius:6px; padding:6px; gap:4px }
.actions button:hover { background:rgb(var(--hover)) }
.apply:hover strong { text-decoration:underline }
.remove,[role=alert] { color:rgb(var(--danger)) }
</style>
