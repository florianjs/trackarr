<template>
  <div class="mx-auto w-full max-w-4xl space-y-6">
    <header class="flex flex-wrap items-center gap-3">
      <h1 class="me-auto flex items-center gap-3 text-2xl font-semibold tracking-tight">
        <Icon name="ph:scales" />{{ t('shell.nav.rules') }}
      </h1>
      <NuxtLink v-if="user?.isAdmin" to="/admin/branding?section=identity" class="btn btn-secondary">
        <Icon name="ph:pencil-simple" />{{ t('common.edit') }}
      </NuxtLink>
    </header>
    <p v-if="error" role="alert" class="card p-6 text-danger">{{ t('rules.error') }}</p>
    <!-- Sanitized by the server -->
    <article v-else-if="data?.html" class="card p-6 sm:p-8"><div class="forum-prose" v-html="data.html" /></article>
    <p v-else class="card p-6 text-text-secondary">{{ t('rules.empty') }}</p>
  </div>
</template>

<script setup lang="ts">
const { t } = useI18n();
const { user } = useUserSession();
useHead({ title: () => t('shell.nav.rules') });
const { data, error } = await useFetch<{ html: string | null }>('/api/rules');
</script>
