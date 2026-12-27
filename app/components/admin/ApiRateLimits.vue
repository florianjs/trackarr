<template>
  <div class="card">
    <div class="card-header">
      <div class="flex items-center gap-2">
        <Icon name="ph:gauge" class="text-text-muted" />
        <h3 class="text-sm font-medium text-text-primary"><slot name="title" /></h3>
      </div>
    </div>
    <div class="card-body space-y-6">
      <p class="text-xs text-text-muted"><slot name="intro" /></p>
      <SettingsGroup :label="t('admin.torznabRateLimit.windowLabel')" :description="t('admin.torznabRateLimit.windowDescription')">
        <div class="flex flex-wrap items-center gap-3">
          <input
            v-model.number="draft.windowSeconds" type="number" min="10" max="3600"
            class="input w-24" :aria-label="t('admin.torznabRateLimit.windowLabel')" :disabled="disabled || saving"
          />
          <span class="text-sm text-text-muted">{{ t('admin.torznabRateLimit.seconds') }}</span>
          <span class="ms-auto text-xs text-text-muted font-mono">{{ formattedWindow }}</span>
        </div>
      </SettingsGroup>
      <SettingsGroup v-for="field in fields" :key="field.id" :label="field.label" :description="field.description">
        <div class="flex flex-wrap items-center gap-3">
          <input
            v-model.number="draft.limits[field.id]" type="number" min="1" :max="field.max"
            class="input w-24" :aria-label="field.label" :disabled="disabled || saving"
          />
          <span class="text-sm text-text-muted">
            {{ t('admin.torznabRateLimit.perWindow', { window: formattedWindow }) }}
          </span>
        </div>
        <div class="mt-2" aria-hidden="true">
          <div class="h-1.5 bg-bg-tertiary rounded-full overflow-hidden">
            <div class="h-full bg-gradient-to-r from-success to-yellow-500" :style="{ width: gaugeWidth(field) }" />
          </div>
          <div class="flex justify-between mt-1 text-xs text-text-muted">
            <span>{{ t('admin.torznabRateLimit.strict') }}</span>
            <span>{{ t('admin.torznabRateLimit.generous') }}</span>
          </div>
        </div>
      </SettingsGroup>
      <div v-if="presets.length" class="border-t border-border pt-4">
        <p class="text-xs font-bold text-text-muted mb-3">{{ t('admin.torznabRateLimit.presets') }}</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="preset in presets" :key="preset.label" type="button"
            class="px-3 py-1.5 bg-bg-tertiary border border-border rounded text-xs hover:border-white/20 transition-colors"
            :disabled="disabled || saving" @click="applyPreset(preset)"
          >{{ preset.label }}</button>
        </div>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <p class="text-xs text-text-muted">
          <Icon name="ph:info" class="inline-block align-[-2px] me-1" /><slot name="note">{{ t('admin.torznabRateLimit.immediateNote') }}</slot>
        </p>
        <button
          type="button" class="px-4 py-2 bg-text-primary text-bg-primary text-xs font-bold rounded hover:opacity-90 transition-opacity disabled:opacity-50 flex shrink-0 items-center gap-2"
          :disabled="disabled || saving || !canSave || !valid"
          @click="$emit('save')"
        >
          <Icon v-if="saving" name="ph:circle-notch" class="animate-spin" />
          {{ saving ? t('common.saving') : t('common.saveChanges') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
export interface ApiRateLimitDraft { windowSeconds: number; limits: Record<string, number> }
export interface ApiRateLimitField { id: string; label: string; description: string; max: number; reference: number }
export interface ApiRateLimitPreset { label: string; windowSeconds: number; limits: Record<string, number> }

const draft = defineModel<ApiRateLimitDraft>('draft', { required: true });
const props = defineProps<{
  fields: ApiRateLimitField[];
  presets: ApiRateLimitPreset[];
  disabled?: boolean;
  saving?: boolean;
  canSave: boolean;
}>();
defineEmits<{ save: [] }>();
const { t } = useI18n();

function inRange(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}
const valid = computed(() => inRange(draft.value.windowSeconds, 10, 3600) &&
  props.fields.every(field => inRange(draft.value.limits[field.id] ?? 0, 1, field.max)));
const formattedWindow = computed(() => {
  const seconds = draft.value.windowSeconds;
  if (!inRange(seconds, 10, 3600)) return '—';
  if (seconds === 3600) return '1h';
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
});
function gaugeWidth(field: ApiRateLimitField) {
  const value = Number(draft.value.limits[field.id]) || 0;
  return `${Math.max(0, Math.min(value / field.reference * 100, 100))}%`;
}
function applyPreset(preset: ApiRateLimitPreset) {
  draft.value = { windowSeconds: preset.windowSeconds, limits: { ...preset.limits } };
}
</script>
