<template>
  <!-- Admins only, and only while a published security release is not installed -->
  <NuxtLink
    v-if="isAdmin && status?.securityUpdate"
    to="/admin/security"
    role="alert"
    class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 sm:px-6 py-2.5 border-b border-error/40 bg-error/15 text-error text-sm hover:bg-error/20 transition-colors"
  >
    <Icon name="ph:shield-warning-fill" class="text-lg shrink-0" aria-hidden="true" />
    <span class="font-semibold uppercase tracking-wide text-xs">{{ t('updates.banner.title') }}</span>
    <span class="text-text-primary">
      {{ t('updates.banner.text', { version: status.latestRelease?.version ?? '' }) }}
    </span>
    <span class="ms-auto inline-flex items-center gap-1 font-medium underline underline-offset-2">
      {{ t('updates.banner.action') }}
      <Icon name="ph:arrow-right" class="rtl:-scale-x-100" aria-hidden="true" />
    </span>
  </NuxtLink>

  <!-- No security fix, but an update that needs a manual step: read before updating -->
  <NuxtLink
    v-else-if="isAdmin && status?.actionRequired"
    to="/admin/security"
    class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 sm:px-6 py-2.5 border-b border-leech/40 bg-leech/10 text-leech text-sm hover:bg-leech/15 transition-colors"
  >
    <Icon name="ph:list-checks" class="text-lg shrink-0" aria-hidden="true" />
    <span class="font-semibold uppercase tracking-wide text-xs">{{ t('updates.banner.actionTitle') }}</span>
    <span class="text-text-primary">
      {{ t('updates.banner.actionText', { version: status.actionReleases[0]?.version ?? '' }) }}
    </span>
    <span class="ms-auto inline-flex items-center gap-1 font-medium underline underline-offset-2">
      {{ t('updates.banner.actionLink') }}
      <Icon name="ph:arrow-right" class="rtl:-scale-x-100" aria-hidden="true" />
    </span>
  </NuxtLink>
</template>

<script setup lang="ts">
const { t } = useI18n();
const { status, isAdmin } = useReleaseStatus();
</script>
