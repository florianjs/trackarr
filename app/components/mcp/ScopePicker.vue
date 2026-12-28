<template>
  <div class="groups">
    <details v-for="group in groups" :key="group.id" :open="groups.length <= 2" class="group">
      <summary>
        <span>{{ t('mcp.groups.' + group.id) }}</span>
        <span class="count">{{ selectedIn(group.scopes) }} / {{ group.scopes.length }}</span>
      </summary>
      <ul class="scopes">
        <li v-for="scope in group.scopes" :key="scope">
          <label :class="{ on: selected.includes(scope), off: disabled }">
            <Icon :name="icon(scope)" class="symbol" aria-hidden="true" />
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium text-text-primary">{{ t('mcp.scopes.' + scope + '.label') }}</span>
              <span v-if="te('mcp.scopes.' + scope + '.description')" class="mt-0.5 block text-xs leading-relaxed text-text-secondary">{{ t('mcp.scopes.' + scope + '.description') }}</span>
            </span>
            <input v-model="selected" type="checkbox" :value="scope" :disabled="disabled" />
          </label>
        </li>
      </ul>
    </details>
  </div>
</template>

<script setup lang="ts">
import { MCP_GROUPS, type McpScope } from '~~/shared/utils/mcp';

const props = defineProps<{ available: readonly McpScope[]; disabled?: boolean }>();
const selected = defineModel<McpScope[]>({ required: true });
const { t, te } = useI18n();
const icons: Partial<Record<McpScope, string>> = {
  'catalog.read': 'ph:magnifying-glass',
  'catalog.download': 'ph:download-simple',
  'uploads.read': 'ph:upload-simple',
  'uploads.create': 'ph:cloud-arrow-up',
  'import.prepare': 'ph:gear',
  'import.match': 'ph:link-simple',
  'import.download': 'ph:download-simple',
  'import.metadata': 'ph:magnifying-glass',
};
const icon = (scope: McpScope) => icons[scope] ?? 'ph:shield-check';
const groups = computed(() => MCP_GROUPS.map(group => ({
  id: group.id,
  scopes: group.scopes.filter(scope => props.available.includes(scope)),
})).filter(group => group.scopes.length));
function selectedIn(scopes: readonly McpScope[]) {
  return scopes.filter(scope => selected.value.includes(scope)).length;
}
</script>

<style scoped>
.groups { display:grid; gap:10px }
.group { overflow:hidden; border:1px solid rgb(var(--line)); border-radius:var(--room-radius,12px); background:rgb(var(--ink)/.015) }
summary { display:flex; align-items:center; justify-content:space-between; gap:12px; cursor:pointer; padding:12px 16px; font-size:14px; font-weight:600; color:rgb(var(--ink)) }
summary::-webkit-details-marker { display:none }
.count { font-size:12px; font-weight:400; color:rgb(var(--ink-2)) }
.group[open] summary { border-bottom:1px solid rgb(var(--line)) }
li + li { border-top:1px solid rgb(var(--line)) }
label { display:flex; align-items:center; gap:14px; padding:14px 16px; cursor:pointer; transition:background-color .16s ease }
label:hover { background:rgb(var(--ink)/.03) }
label:focus-within { outline:2px solid var(--site-tone,rgb(var(--ink))); outline-offset:-2px }
label.off { cursor:not-allowed; opacity:.6 }
.symbol { flex:none; font-size:20px; color:rgb(var(--ink-3)) }
.on .symbol { color:var(--site-tone,rgb(var(--ink))) }
/* A switch drawn on the checkbox: the keyboard and screen readers keep the native control */
input { appearance:none; flex:none; width:40px; height:24px; border-radius:99px; background:rgb(var(--line-strong)); cursor:inherit; transition:background-color .16s ease; outline:none }
input::before { content:""; display:block; width:18px; height:18px; margin:3px; border-radius:50%; background:#fff; transition:transform .16s ease }
input:checked { background:var(--site-tone,rgb(var(--ink))) }
input:checked::before { transform:translateX(16px); background:rgb(var(--surface)) }
[dir=rtl] input:checked::before { transform:translateX(-16px) }
@media (forced-colors:active) { input { appearance:auto } input::before { content:none } }
@media (prefers-reduced-motion:reduce) { label,input,input::before { transition:none } }
</style>
