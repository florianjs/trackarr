<template>
  <div class="stack">
    <div v-for="(row,i) in rows" :key="row.id" class="block-row" :data-block="row.type">
      <div class="line">
        <button class="name" type="button" :aria-expanded="row.id === selected" @click="selected = selected === row.id ? '' : row.id">
          <Icon :name="icon(row.type)" /><span class="block-title">{{ row.titles[language] || label(row.type) }}</span>
          <Icon :name="selected === row.id ? 'ph:caret-up' : 'ph:caret-down'" />
        </button>
        <button :disabled="!i" :aria-label="t('appearance.home.earlier') + ' ' + label(row.type)" @click="move(i,-1)"><Icon name="ph:arrow-up" /></button>
        <button :disabled="i === rows.length - 1" :aria-label="t('appearance.home.later') + ' ' + label(row.type)" @click="move(i,1)"><Icon name="ph:arrow-down" /></button>
        <button :aria-label="t('common.remove') + ' ' + label(row.type)" @click="rows.splice(i,1)"><Icon name="ph:trash" /></button>
      </div>
      <p v-if="disabled.includes(row.id)" class="px-3 pb-3 text-xs text-text-secondary">{{ t('appearance.editor.nothing') }}</p>
      <p v-if="hidden[row.id]" class="px-3 pb-3 text-xs text-text-secondary">{{ t('sitePages.when.hidden', { reasons: hidden[row.id]!.map(reason => t('sitePages.when.' + reason)).join(', ') }) }}</p>
      <div v-if="selected === row.id" class="settings">
        <div class="flex gap-2">
          <select v-model="row.half" class="input" :aria-label="t('sitePages.width')">
            <option :value="false">{{ t('sitePages.full') }}</option><option :value="true">{{ t('sitePages.half') }}</option>
          </select>
          <select v-model="row.screens" class="input" :aria-label="t('appearance.options.fields.screens')">
            <option v-for="s in ['all','computer','phone']" :key="s" :value="s">{{ t('appearance.options.values.' + s) }}</option>
          </select>
        </div>
        <label v-if="row.type === 'text' || row.type === 'releases'">{{ t('plugins.title') }} · {{ language }}
          <input v-model="row.titles[language]" class="input" maxlength="80" dir="auto" />
        </label>
        <label v-if="row.type === 'text' && row.text">{{ t('sitePages.text') }} · {{ language }}
          <textarea v-model="row.text[language]" class="input" rows="5" maxlength="1400" dir="auto" />
        </label>
        <template v-if="row.type === 'releases'">
          <label>{{ t('sitePages.order') }}
            <select class="input" :value="row.order ?? 'recent'" @change="row.order = ($event.target as HTMLSelectElement).value as typeof row.order">
              <option v-for="key in PAGE_ORDERS" :key="key" :value="key">{{ t('sitePages.' + key) }}</option>
            </select>
          </label>
          <label><input v-model="row.week" type="checkbox" /> {{ t('sitePages.week') }}</label>
          <label><input v-model="row.uhd" type="checkbox" /> 4K · 2160p</label>
          <label><input v-model="row.grid" type="checkbox" /> {{ t('plugins.posters') }}</label>
          <AdminBlockOptions v-model="row.options" block="latest" :hidden="['heading','title','link','screens','space']" />
        </template>
        <AdminPageConditions v-model="row.when" />
      </div>
    </div>
    <select :disabled="rows.length >= PAGE_LIMIT" class="input" :aria-label="t('appearance.editor.add')" @change="add($event.target as HTMLSelectElement)">
      <option value="">＋ {{ t('appearance.editor.add') }}</option>
      <option v-for="type in available" :key="type" :value="type">{{ label(type) }}</option>
    </select>
  </div>
</template>
<script setup lang="ts">
import { PAGE_LIMIT, PAGE_TYPES, PAGE_ORDERS, type HiddenReason, type PageBlock, type PageLanguage } from '~~/shared/utils/sitePages';
import { newBlock } from '~/utils/pageTemplates';
defineProps<{ language: PageLanguage; disabled: string[]; hidden: Record<string, HiddenReason[]> }>();
const rows = defineModel<PageBlock[]>({ required: true });
const selected = ref('');
const { t } = useI18n();
const { blockLabel, blockIcon } = useHomeBlocks();
const available = computed(() => PAGE_TYPES.filter(type => type === 'releases' || type === 'text' || !rows.value.some(row => row.type === type)));
const label = (type: PageBlock['type']) => type === 'sponsor' ? t('plugins.sponsor') : type === 'text' || type === 'releases' ? t('sitePages.' + type) : blockLabel(type);
const icon = (type: PageBlock['type']) => type === 'sponsor' ? 'ph:handshake-duotone' : type === 'text' ? 'ph:text-t' : type === 'releases' ? 'ph:film-strip' : blockIcon(type);
function add(input: HTMLSelectElement) {
  const type = available.value.find(type => type === input.value);
  if (!type) return;
  const row = newBlock(type);
  rows.value.push(row);
  selected.value = row.id;
  input.value = '';
}
function move(index: number, by: number) {
  const [row] = rows.value.splice(index, 1);
  rows.value.splice(index + by, 0, row!);
}
</script>
<style scoped>
.stack,.settings { display:grid; gap:10px; grid-template-columns:minmax(0,1fr) }
.block-row { border:1px solid rgb(var(--line)); border-radius:12px; background:rgb(var(--surface)) }
.line,.line button { display:flex; align-items:center; gap:6px; min-width:0 }
.line { padding:6px; gap:2px }
.line button { padding:7px; border-radius:8px; flex:none }
.line button:hover { background:rgb(var(--raised)) }
.line button:disabled { opacity:.25 }
.line .name { gap:8px; flex:1; text-align:start; font-weight:500 }
.name .block-title { flex:1; min-width:0; line-height:1.35; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden }
.settings { padding:12px; border-top:1px solid rgb(var(--line)) }
.input { width:100%; min-width:0 }
</style>
