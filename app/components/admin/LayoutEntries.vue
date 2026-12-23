<template>
  <ol class="entries" :aria-label="title" @dragover.prevent="target = rows.length" @dragleave.self="target = -1" @drop.prevent.stop="drop($event, rows.length)">
    <li v-for="(row, i) in rows" :key="row.id" :data-entry="row.id" :class="{ over: target === i, muted: row.hidden }"
      @dragover.prevent.stop="target = i" @drop.prevent.stop="drop($event, i)">
      <div class="line">
        <span draggable="true" class="handle" @dragstart="start($event, row.id)" @dragend="target = -1">
          <Icon name="ph:dots-six-vertical-bold" />
        </span>
        <Icon :name="iconOf(row)" class="text-lg shrink-0 text-free" />
        <strong>{{ nameOf(row) }}</strong>
        <button v-if="isMenuLink(row) || renamable" type="button" class="tool btn-ghost" :aria-expanded="editing === row.id"
          :aria-label="t('common.edit') + ' · ' + nameOf(row)" @click="editing = editing === row.id ? '' : row.id">
          <Icon name="ph:pencil-simple" />
        </button>
        <button v-for="step in [-1, 1]" :key="step" type="button" class="tool btn-ghost" :disabled="!rows[i + step]"
          :aria-label="t(step === 1 ? 'appearance.home.later' : 'appearance.home.earlier') + ' · ' + nameOf(row)"
          @click="emit('place', row.id, i + step)">
          <Icon :name="step === 1 ? 'ph:arrow-down' : 'ph:arrow-up'" />
        </button>
        <button v-if="isMenuLink(row)" type="button" class="tool btn-ghost" :aria-label="t('common.remove') + ' · ' + nameOf(row)" @click="emit('remove', row.id)">
          <Icon name="ph:trash" />
        </button>
        <ToggleSwitch :aria-label="nameOf(row)" :model-value="!row.hidden" :disabled="row.id === 'admin'"
          :title="row.id === 'admin' ? t('appearance.layout.alwaysShown') : undefined"
          @update:model-value="emit('change', row.id, { hidden: $event ? undefined : true })" />
      </div>
      <div v-if="editing === row.id" class="fields">
        <label>{{ t('appearance.layout.name') }}
          <input class="input" :value="labelOf(row)" :maxlength="MAX_LABEL_LENGTH" :placeholder="isMenuLink(row) ? '' : names[row.id]?.text"
            @input="setLabel(row, ($event.target as HTMLInputElement).value)" />
        </label>
        <label v-if="isMenuLink(row)">{{ t('appearance.layout.url') }}
          <input class="input font-mono" :value="row.url" maxlength="500" placeholder="https://… /forum/…" :aria-invalid="!isMenuUrl(row.url.trim())"
            @input="emit('change', row.id, { url: ($event.target as HTMLInputElement).value })" />
        </label>
        <label v-if="groups?.length">{{ t('appearance.layout.group') }}
          <select class="input" :value="groupId" @change="emit('transfer', row.id, ($event.target as HTMLSelectElement).value)">
            <option v-for="group in groups" :key="group.id" :value="group.id">{{ group.text }}</option>
          </select>
        </label>
        <fieldset class="icons">
          <legend>{{ t('appearance.layout.icon') }}</legend>
          <button v-for="name in NAV_ICONS" :key="name" type="button" :aria-pressed="iconOf(row) === name" :aria-label="name.slice(3)" :title="name.slice(3)"
            @click="emit('change', row.id, { icon: name })"><Icon :name="name" /></button>
        </fieldset>
        <button v-if="!isMenuLink(row)" type="button" class="text-xs underline justify-self-start" @click="emit('change', row.id, { label: undefined, icon: undefined })">
          {{ t('common.reset') }}
        </button>
      </div>
    </li>
    <li v-if="!rows.length" class="empty">{{ t('appearance.layout.empty') }}</li>
  </ol>
</template>

<script setup lang="ts">
import {
  MAX_LABEL_LENGTH, NAV_ICONS, isMenuLink, isMenuUrl,
  type AccountEntry, type BarEntry, type NavEntry,
} from '~~/shared/utils/siteLayout';

type Row = NavEntry | BarEntry | AccountEntry;
export type EntryChange = { hidden?: true; label?: string; icon?: (typeof NAV_ICONS)[number]; url?: string };

const props = defineProps<{
  title: string;
  rows: Row[];
  /** Default name and icon of the built-in entries */
  names: Record<string, { text: string; icon: string }>;
  /** Built-in entries can get another name and icon */
  renamable?: boolean;
  groups?: { id: string; text: string }[];
  groupId?: string;
}>();
const emit = defineEmits<{
  place: [id: string, index: number];
  change: [id: string, change: EntryChange];
  remove: [id: string];
  transfer: [id: string, group: string];
}>();
const { t } = useI18n();
const editing = defineModel<string>('editing', { default: '' });
const target = ref(-1);

const labelOf = (row: Row) => ('label' in row ? row.label ?? '' : '');
const nameOf = (row: Row) => labelOf(row) || props.names[row.id]?.text || t('appearance.layout.newLink');
const iconOf = (row: Row) => ('icon' in row && row.icon) || props.names[row.id]?.icon || 'ph:link';
function setLabel(row: Row, value: string) {
  emit('change', row.id, { label: isMenuLink(row) ? value : value.trim() ? value : undefined });
}

// The id travels with the drag, so an entry can be dropped on another group
function start(event: DragEvent, id: string) {
  event.dataTransfer?.setData('text/plain', id);
  event.dataTransfer?.setDragImage((event.currentTarget as HTMLElement).parentElement!, 20, 20);
}
function drop(event: DragEvent, index: number) {
  target.value = -1;
  const id = event.dataTransfer?.getData('text/plain');
  if (id) emit('place', id, index);
}
</script>

<style scoped>
.entries { border:1px solid rgb(var(--line)); border-radius:10px; overflow:hidden }
li + li { border-top:1px solid rgb(var(--line)) }
li.over { box-shadow:inset 0 2px rgb(var(--free)) }
.line { display:flex; align-items:center; gap:8px; padding:7px 12px 7px 6px; font-size:14px }
.handle,.tool { display:grid; place-items:center; width:30px; height:30px; flex:none; border-radius:8px; font-size:16px }
.handle { cursor:grab; color:rgb(var(--ink-2)) }
.tool:disabled { opacity:.25 }
strong { flex:1; min-width:0; font-weight:500; overflow-wrap:anywhere }
.muted strong { color:rgb(var(--ink-3)); text-decoration:line-through }
.fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:12px; padding:6px 14px 14px 44px }
label,legend { font-size:13px; color:rgb(var(--ink-2)) }
.input { display:block; width:100%; margin-top:5px; font-size:14px }
.input[aria-invalid=true] { border-color:rgb(var(--danger)) }
.icons { grid-column:1/-1; min-width:0 }
.icons button { display:inline-grid; place-items:center; width:34px; height:34px; border-radius:8px; font-size:18px; color:rgb(var(--ink-2)) }
.icons button:hover { background:rgb(var(--hover)) }
.icons button[aria-pressed=true] { color:rgb(var(--free)); background:rgb(var(--free)/.15) }
.empty { padding:14px; font-size:13px; color:rgb(var(--ink-3)) }
@media(max-width:600px) { .handle { display:none } .line { padding-inline-start:12px; gap:5px } .fields { padding-inline-start:14px } }
</style>
