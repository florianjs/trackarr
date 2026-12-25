<template>
  <div class="options">
    <section v-for="group in groups" :key="group.id" :aria-labelledby="uid + group.id">
      <h3 :id="uid + group.id">{{ t('appearance.options.groups.' + group.id) }}</h3>
      <div v-for="[name, field] in group.fields" :key="name" class="field" :data-option="name">
        <label v-if="field.kind === 'switch'" class="line">{{ label(name) }}
          <ToggleSwitch :model-value="Boolean(values[name])" :aria-label="label(name)" @update:model-value="set(name, $event)" />
        </label>
        <label v-else-if="field.kind === 'text'">{{ label(name) }}
          <input class="input mt-1" type="text" :maxlength="field.max" :value="typing?.name === name ? typing.value : values[name]" :placeholder="t('appearance.options.titleHint')"
            @input="type(name, ($event.target as HTMLInputElement).value)" @blur="typing = undefined" />
        </label>
        <label v-else-if="field.kind === 'range'">
          <span class="line">{{ label(name) }}<output class="num">{{ field.unit === 's' ? t('appearance.options.seconds', { n: values[name] }) : values[name] }}</output></span>
          <input type="range" :min="field.min" :max="field.max" :step="field.step ?? 1" :value="values[name]" @input="set(name, Number(($event.target as HTMLInputElement).value))" />
        </label>
        <div v-else-if="field.kind === 'backdrop'" role="group" :aria-label="label(name)">
          <span>{{ label(name) }}</span>
          <QuestBackgroundPicker :model-value="String(values[name])" @update:model-value="set(name, $event)">
            <template #custom><slot name="questImage" /></template>
          </QuestBackgroundPicker>
        </div>
        <div v-else role="group" :aria-label="label(name)">
          <span>{{ label(name) }}</span>
          <div class="choices">
            <button v-for="choice in choices(name, field)" :key="choice.id" type="button" :aria-pressed="picked(name, field, choice.id)" @click="pick(name, field, choice.id)">
              <Icon v-if="field.kind !== 'pick' && choice.id && picked(name, field, choice.id)" name="ph:check-bold" />{{ choice.text }}
            </button>
          </div>
          <select v-if="field.kind === 'categories' && branches.length" class="input mt-2" :aria-label="t('appearance.options.addCategory')" @change="addCategory(name, field, $event.target as HTMLSelectElement)">
            <option value="">{{ t('appearance.options.addCategory') }}</option>
            <optgroup v-for="root in branches" :key="root.id" :label="root.name">
              <option v-for="row in root.below" :key="row.id" :value="row.id" :disabled="listed(name).includes(row.id)">{{ row.path }}</option>
            </optgroup>
          </select>
          <p v-if="name === 'scroll' && (values.scroll === 'auto' || values.scroll === 'marquee')" class="hint">{{ t('appearance.options.motionHint') }}</p>
        </div>
      </div>
    </section>
    <button v-if="model" type="button" class="btn btn-secondary w-full" @click="model = undefined"><Icon name="ph:arrow-counter-clockwise" />{{ t('appearance.options.reset') }}</button>
  </div>
</template>

<script setup lang="ts">
import { flattenCategories } from '~~/shared/utils/categoryTree';
import { BLOCK_OPTIONS, blockOptions, cleanOptions, type OptionField, type StoredOptions } from '~~/shared/utils/homeOptions';

const props = defineProps<{ block: keyof typeof BLOCK_OPTIONS; hidden: string[] }>();
const model = defineModel<StoredOptions>();
const { t } = useI18n();
const uid = useId();
const { data: categories } = useSharedFetch<{ id: string; name: string }[]>('/api/categories');

const values = computed(() => blockOptions(props.block, model.value) as StoredOptions);
const label = (name: string) => t('appearance.options.fields.' + name);

const GROUPS = {
  content: ['heading', 'title', 'link', 'categories', 'count', 'facts', 'description', 'greeting', 'since', 'stats', 'buttons', 'numbers', 'posters', 'score', 'icons'],
  motion: ['scroll', 'speed', 'transition', 'interval', 'arrows', 'dots', 'hover'],
  look: ['questBackdrop', 'size', 'cover', 'shape', 'height', 'lead', 'columns', 'look', 'tone', 'align', 'density', 'gap', 'caption', 'veil'],
  place: ['space', 'screens'],
};
const groups = computed(() => {
  const fields = Object.entries<OptionField>(BLOCK_OPTIONS[props.block]).filter(([name, { when }]) =>
    !props.hidden.includes(name) && (!when || when.is.includes(String(values.value[when.field]))));
  return Object.entries(GROUPS)
    .map(([id, names]) => ({ id, fields: names.flatMap((name) => fields.filter(([field]) => field === name)) }))
    .filter((group) => group.fields.length);
});

function set(name: string, value: StoredOptions[string]) {
  model.value = cleanOptions(props.block, { ...model.value, [name]: value });
}

// The stored title is trimmed: show what is typed, or a space would vanish at once
const typing = ref<{ name: string; value: string }>();
function type(name: string, value: string) {
  typing.value = { name, value };
  set(name, value);
}

// Main categories are buttons, their children wait in a list: a site has dozens
const known = computed(() => flattenCategories(categories.value ?? []));
const branches = computed(() => known.value.filter((row) => !row.depth)
  .map((root) => ({ ...root, below: known.value.filter((row) => row.ancestors[0] === root.id) })).filter((root) => root.below.length));
function addCategory(name: string, field: OptionField, select: HTMLSelectElement) {
  if (select.value) pick(name, field, select.value);
  select.value = '';
}

// ---- One choice, several, or categories (none ticked meaning all)
function choices(name: string, field: OptionField) {
  if (field.kind === 'categories') {
    return [{ id: '', text: t('appearance.home.allCategories') }, ...known.value.filter((row) => !row.depth || listed(name).includes(row.id)).map((row) => ({ id: row.id, text: row.path }))];
  }
  return 'values' in field ? field.values.map((id) => ({ id, text: t('appearance.options.values.' + id) })) : [];
}
const listed = (name: string) => values.value[name] as string[];
function picked(name: string, field: OptionField, id: string) {
  if (field.kind === 'pick') return values.value[name] === id;
  return id ? listed(name).includes(id) : !listed(name).length;
}
function pick(name: string, field: OptionField, id: string) {
  if (field.kind === 'pick') return set(name, id);
  if (!id) return set(name, []);
  // Forget deleted categories on the way
  const kept = field.kind === 'categories' ? listed(name).filter((item) => known.value.some((row) => row.id === item)) : listed(name);
  set(name, kept.includes(id) ? kept.filter((item) => item !== id) : [...kept, id]);
}
</script>

<style scoped>
section { padding-block:16px; border-top:1px solid rgb(var(--line)) }
h3 { margin-bottom:6px; font-size:12px; font-weight:600; color:rgb(var(--ink-2)) }
.field { padding-block:8px }
.field label:not(.line) { display:block }
.field .input { width:100% }
.line { display:flex; align-items:center; justify-content:space-between; gap:12px }
input[type=range] { width:100%; margin-top:8px; accent-color:rgb(var(--free)) }
.choices { display:flex; flex-wrap:wrap; gap:6px; margin-top:7px }
.choices button { display:inline-flex; align-items:center; gap:5px; min-height:32px; padding:4px 11px; border:1px solid rgb(var(--line-strong)); border-radius:8px; font-size:13px; text-align:start }
.choices button:hover { background:rgb(var(--hover)) }
.choices button[aria-pressed=true] { border-color:rgb(var(--free)); background:rgb(var(--free)/.16) }
.hint { margin-top:8px; font-size:12px; color:rgb(var(--ink-2)) }
</style>
