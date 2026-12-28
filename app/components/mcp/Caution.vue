<template>
  <section :aria-labelledby="titleId" class="min-w-0 rounded-lg border border-warning/40 bg-warning/10 p-4 sm:p-5">
    <component :is="heading" :id="titleId" class="flex items-start gap-2 text-base font-semibold text-warning">
      <Icon name="ph:warning-fill" class="mt-0.5 shrink-0 text-xl" aria-hidden="true" />
      <span>{{ t('mcp.caution.title') }}</span>
    </component>
    <p class="mt-2 text-sm leading-relaxed text-text-primary">{{ t('mcp.caution.intro') }}</p>
    <ul class="mt-3 list-disc space-y-2 ps-5 text-sm leading-relaxed text-text-primary">
      <li>{{ t('mcp.caution.otherMembers') }}</li>
      <li>{{ t('mcp.caution.agentActions') }}</li>
      <li>{{ t('mcp.caution.leastPrivilege') }}</li>
      <li>{{ t('mcp.caution.localModel') }}</li>
    </ul>
  </section>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ heading?: 'h2' | 'h3' }>(), { heading: 'h3' });
const { t } = useI18n();
const titleId = useId();
</script>
