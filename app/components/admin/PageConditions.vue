<template>
  <details class="conditions" :open="active > 0">
    <summary>{{ t('sitePages.when.title') }}<span v-if="active"> · {{ active }}</span></summary>
    <p class="text-xs text-text-secondary">{{ t('sitePages.when.hint') }}</p>
    <label>{{ t('sitePages.when.role') }}
      <select class="input" :value="when?.role ?? ''" @change="set('role', PAGE_ROLES.find(r => r === value($event)))">
        <option value="">{{ t('sitePages.when.any') }}</option>
        <option v-for="role in PAGE_ROLES" :key="role" :value="role">{{ t('sitePages.' + role) }}</option>
      </select>
    </label>
    <div v-for="rule in rules" :key="rule.key" class="pair">
      <label>{{ t('sitePages.when.' + rule.key) }}
        <select class="input" :value="when?.[rule.key]?.op ?? ''" @change="setOp(rule.key, value($event))">
          <option value="">{{ t('sitePages.when.any') }}</option>
          <option value="under">{{ t('sitePages.when.under') }}</option>
          <option value="from">{{ t('sitePages.when.atLeast') }}</option>
        </select>
      </label>
      <input v-if="when?.[rule.key]" class="input" type="number" required :min="rule.min" :max="rule.max" :step="rule.step"
        :aria-label="t('sitePages.when.' + rule.key)" :value="rule.current" @change="setNumber(rule.key, $event)" />
    </div>
    <div class="pair">
      <label>{{ t('sitePages.when.plugin') }}
        <select class="input" :value="when?.plugin?.id ?? ''" @change="setPlugin(value($event))">
          <option value="">{{ t('sitePages.when.any') }}</option>
          <option v-for="id in CONDITION_PLUGINS" :key="id" :value="id">{{ pluginLabel(id) }}</option>
        </select>
      </label>
      <select v-if="when?.plugin" class="input" :aria-label="t('sitePages.when.plugin')" :value="String(when.plugin.on)"
        @change="set('plugin', { id: when.plugin.id, on: value($event) === 'true' })">
        <option value="true">{{ t('common.enabled') }}</option>
        <option value="false">{{ t('common.disabled') }}</option>
      </select>
    </div>
    <div class="pair">
      <label v-for="edge in (['from', 'until'] as const)" :key="edge">{{ t('sitePages.when.' + edge) }}
        <input class="input" type="datetime-local" :value="localDate(when?.[edge])" @change="setDate(edge, value($event))" />
      </label>
    </div>
  </details>
</template>

<script setup lang="ts">
import { CONDITION_PLUGINS, PAGE_ROLES, type BlockConditions, type ConditionPlugin } from '~~/shared/utils/sitePages';
const when = defineModel<BlockConditions | undefined>({ required: true });
const { t } = useI18n();
const { blockLabel } = useHomeBlocks();
const active = computed(() => Object.keys(when.value ?? {}).length);
const rules = computed(() => [
  { key: 'age' as const, min: 1, max: 3650, step: 1, current: when.value?.age?.days },
  { key: 'ratio' as const, min: 0, max: 1000, step: 0.05, current: when.value?.ratio?.value },
]);
const value = (event: Event) => (event.target as HTMLSelectElement | HTMLInputElement).value;
const pluginLabel = (id: ConditionPlugin) => id === 'shoutbox' || id === 'quests' ? blockLabel(id) : t('plugins.' + id);

// Drop unset keys, so a block without conditions is saved exactly as before.
function set<K extends keyof BlockConditions>(key: K, next: BlockConditions[K]) {
  const { [key]: _, ...rest } = when.value ?? {};
  const all: BlockConditions = next === undefined ? rest : { ...rest, [key]: next };
  when.value = Object.keys(all).length ? all : undefined;
}
function setOp(key: 'age' | 'ratio', op: string) {
  if (op !== 'under' && op !== 'from') return set(key, undefined);
  if (key === 'age') set('age', { op, days: when.value?.age?.days ?? 7 });
  else set('ratio', { op, value: when.value?.ratio?.value ?? 1 });
}
function setNumber(key: 'age' | 'ratio', event: Event) {
  const input = event.target as HTMLInputElement;
  if (key === 'age' && when.value?.age && input.validity.valid) set('age', { ...when.value.age, days: input.valueAsNumber });
  else if (key === 'ratio' && when.value?.ratio && !input.validity.badInput && input.value && input.valueAsNumber >= 0 && input.valueAsNumber <= 1000) {
    set('ratio', { ...when.value.ratio, value: input.valueAsNumber });
  } else input.value = String(key === 'age' ? when.value?.age?.days : when.value?.ratio?.value);
}
function setPlugin(id: string) {
  const plugin = CONDITION_PLUGINS.find(row => row === id);
  set('plugin', plugin && { id: plugin, on: when.value?.plugin?.on ?? true });
}
function setDate(edge: 'from' | 'until', input: string) {
  set(edge, input ? new Date(input).toISOString() : undefined);
}
function localDate(iso?: string) {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
</script>

<style scoped>
.conditions { border-top:1px solid rgb(var(--line)); padding-top:10px }
.conditions[open] { display:grid; gap:10px }
summary { cursor:pointer; font-weight:500 }
.pair { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; align-items:end }
.input { width:100%; min-width:0 }
</style>
