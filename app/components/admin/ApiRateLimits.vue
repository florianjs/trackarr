<template>
  <section class="card" aria-labelledby="api-limits">
    <div class="card-body">
      <h3 id="api-limits" class="panel-title">{{ t('mcp.api.rateLimit.label') }}</h3>
      <p class="mt-1 max-w-prose text-sm text-text-secondary">{{ t('mcp.api.rateLimit.description') }}</p>

      <div class="limits" role="group" :aria-label="t('mcp.api.rateLimit.label')">
        <label v-for="field in fields" :key="field.id">
          <span class="block text-sm font-semibold">{{ t(field.label) }}</span>
          <span class="mt-0.5 block text-xs text-text-secondary">{{ t(field.description) }}</span>
          <input v-model.number="draft.limits[field.id]" type="number" :min="field.min" :max="field.max"
            :aria-invalid="!valid" :disabled="disabled" />
        </label>
      </div>
      <label class="window">
        <span>{{ t('admin.torznabRateLimit.windowLabel') }}</span>
        <input v-model.number="draft.windowSeconds" type="number" min="10" max="3600" :aria-label="t('admin.torznabRateLimit.windowLabel')" :aria-invalid="!valid" :disabled="disabled" />
        <span>{{ t('admin.torznabRateLimit.seconds') }}</span>
      </label>
      <p class="text-sm" :class="valid ? 'text-text-secondary' : 'text-error'" role="status">
        {{ valid ? t('mcp.api.rateLimit.after', { seconds: draft.windowSeconds }) : t('mcp.api.rateLimit.bounds') }}
      </p>

      <h4 id="api-presets" class="mb-3 mt-8 text-sm font-semibold">{{ t('mcp.api.rateLimit.presets') }}</h4>
      <div class="grid grid-cols-2 gap-3 md:grid-cols-4" role="group" aria-labelledby="api-presets">
        <button v-for="preset in presets" :key="preset.id" type="button" class="preset" :disabled="disabled"
          :aria-pressed="draft.windowSeconds === 60 && fields.every(field => draft.limits[field.id] === preset.limits[field.id])"
          @click="draft = { windowSeconds: 60, limits: { ...preset.limits } }">
          <span class="block text-sm font-semibold">{{ t('admin.torznabRateLimit.' + preset.id) }}</span>
          <span class="mt-0.5 block text-xs text-text-secondary">
            {{ t('mcp.api.rateLimit.requests') }} {{ preset.limits.requests }} · {{ t('mcp.api.rateLimit.writes') }} {{ preset.limits.writes }}
          </span>
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { validRateLimit, type ApiRateLimitDraft } from '~/utils/apiRateLimit';

const draft = defineModel<ApiRateLimitDraft>({ required: true });
defineProps<{ disabled?: boolean }>();
const { t } = useI18n();
const fields = [
  { id: 'requests', label: 'mcp.api.rateLimit.requests', description: 'mcp.api.rateLimit.requestsDescription', min: 1, max: 1000 },
  { id: 'writes', label: 'mcp.api.rateLimit.writes', description: 'mcp.api.rateLimit.writesDescription', min: 1, max: 500 },
] as const;
const valid = computed(() => validRateLimit(draft.value));
const presets = [
  { id: 'strict', limits: { requests: 20, writes: 5 } },
  { id: 'default', limits: { requests: 60, writes: 20 } },
  { id: 'relaxed', limits: { requests: 90, writes: 30 } },
  { id: 'generous', limits: { requests: 150, writes: 50 } },
] as const;
</script>

<style scoped>
.window { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin:24px 0 10px; font:500 clamp(18px,2vw,23px)/2.1 var(--display); letter-spacing:-.015em }
.window input { width:4.4em; margin-inline:.2em; padding:.12em .3em; text-align:center; font:inherit; line-height:1.4; color:var(--site-tone); background:var(--wash); border:0; border-bottom:2px solid var(--site-tone); border-radius:7px 7px 0 0; appearance:textfield }
.limits { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr)); gap:14px; margin-top:24px }
.limits label { padding:14px; border:1px solid rgb(var(--line)); border-radius:var(--room-radius) }
.limits input { width:100%; margin-top:12px; padding:8px 10px; border:1px solid rgb(var(--line)); border-radius:8px; color:rgb(var(--ink)); background:rgb(var(--bg)) }
.window input::-webkit-inner-spin-button { appearance:none }
.window input:focus-visible { outline:2px solid var(--site-tone); outline-offset:2px }
.window input[aria-invalid=true] { color:rgb(var(--danger)); border-color:rgb(var(--danger)) }
.preset { padding:13px 15px; text-align:start; border:1px solid rgb(var(--line)); border-radius:var(--room-radius) }
.preset:hover { border-color:rgb(var(--line-strong)) }
.preset[aria-pressed=true] { border-color:var(--site-tone); box-shadow:inset 0 0 0 1px var(--site-tone); background:var(--wash) }
</style>
