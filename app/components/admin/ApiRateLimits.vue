<template>
  <section class="card" aria-labelledby="api-limits">
    <div class="card-body">
      <h3 id="api-limits" class="panel-title">{{ t('mcp.api.rateLimit.label') }}</h3>
      <p class="mt-1 max-w-prose text-sm text-text-secondary">{{ t('mcp.api.rateLimit.description') }}</p>

      <i18n-t keypath="mcp.api.rateLimit.sentence" scope="global" tag="p" class="sentence">
        <template #count>
          <input v-model.number="draft.requestLimit" type="number" min="1" max="1000" :aria-label="t('mcp.api.rateLimit.requests')" :aria-invalid="!valid" :disabled="disabled" />
        </template>
        <template #seconds>
          <input v-model.number="draft.windowSeconds" type="number" min="10" max="3600" :aria-label="t('admin.torznabRateLimit.windowLabel')" :aria-invalid="!valid" :disabled="disabled" />
        </template>
      </i18n-t>
      <p class="text-sm" :class="valid ? 'text-text-secondary' : 'text-error'" role="status">
        {{ valid ? t('mcp.api.rateLimit.after', { seconds: draft.windowSeconds }) : t('mcp.api.rateLimit.bounds') }}
      </p>

      <h4 id="api-presets" class="mb-3 mt-8 text-sm font-semibold">{{ t('mcp.api.rateLimit.presets') }}</h4>
      <div class="grid grid-cols-2 gap-3 md:grid-cols-4" role="group" aria-labelledby="api-presets">
        <button v-for="preset in presets" :key="preset.id" type="button" class="preset" :disabled="disabled"
          :aria-pressed="draft.windowSeconds === 60 && draft.requestLimit === preset.limit" @click="draft = { windowSeconds: 60, requestLimit: preset.limit }">
          <span class="block text-sm font-semibold">{{ t('admin.torznabRateLimit.' + preset.id) }}</span>
          <span class="mt-0.5 block text-xs text-text-secondary">{{ t('mcp.api.rateLimit.perMinute', { count: preset.limit }) }}</span>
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
const valid = computed(() => validRateLimit(draft.value));
const presets = [
  { id: 'strict', limit: 20 }, { id: 'default', limit: 60 }, { id: 'relaxed', limit: 90 }, { id: 'generous', limit: 150 },
] as const;
</script>

<style scoped>
.sentence { margin:26px 0 10px; font:500 clamp(18px,2vw,23px)/2.1 var(--display); letter-spacing:-.015em }
.sentence input { width:4.4em; margin-inline:.2em; padding:.12em .3em; text-align:center; font:inherit; line-height:1.4; color:var(--site-tone); background:var(--wash); border:0; border-bottom:2px solid var(--site-tone); border-radius:7px 7px 0 0; appearance:textfield }
.sentence input::-webkit-inner-spin-button { appearance:none }
.sentence input:focus-visible { outline:2px solid var(--site-tone); outline-offset:2px }
.sentence input[aria-invalid=true] { color:rgb(var(--danger)); border-color:rgb(var(--danger)) }
.preset { padding:13px 15px; text-align:start; border:1px solid rgb(var(--line)); border-radius:var(--room-radius) }
.preset:hover { border-color:rgb(var(--line-strong)) }
.preset[aria-pressed=true] { border-color:var(--site-tone); box-shadow:inset 0 0 0 1px var(--site-tone); background:var(--wash) }
</style>
