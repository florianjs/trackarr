<template>
  <div class="space-y-2">
    <details
      v-for="group in groups"
      :key="group.id"
      :open="groups.length <= 2"
      class="rounded border border-border bg-bg-secondary"
    >
      <summary class="cursor-pointer rounded px-3 py-2 text-sm font-medium">
        <span>{{ t('mcp.groups.' + group.id) }}</span>
        <span class="ms-2 text-xs font-normal text-text-muted">{{ selectedIn(group.scopes) }} / {{ group.scopes.length }}</span>
      </summary>
      <div class="space-y-2 border-t border-border px-3 py-3">
        <label v-for="scope in group.scopes" :key="scope" class="flex items-start gap-2.5 text-sm">
          <input
            v-model="selected"
            type="checkbox"
            :value="scope"
            :disabled="disabled"
            class="mt-0.5 size-4 rounded border-border accent-[var(--site-tone)]"
          />
          <span>{{ t('mcp.scopes.' + scope + '.label') }}</span>
        </label>
      </div>
    </details>
  </div>
</template>

<script setup lang="ts">
import { MCP_GROUPS, type McpScope } from '~~/shared/utils/mcp';

const props = defineProps<{ available: readonly McpScope[]; disabled?: boolean }>();
const selected = defineModel<McpScope[]>({ required: true });
const { t } = useI18n();
const groups = computed(() => MCP_GROUPS.map(group => ({
  id: group.id,
  scopes: group.scopes.filter(scope => props.available.includes(scope)),
})).filter(group => group.scopes.length));
function selectedIn(scopes: readonly McpScope[]) {
  return scopes.filter(scope => selected.value.includes(scope)).length;
}
</script>
