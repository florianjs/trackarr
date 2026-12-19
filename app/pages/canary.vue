<template>
  <!-- Public: members read it inside the site, visitors on a bare page -->
  <NuxtLayout v-if="loggedIn" name="default">
    <CanaryStatement />
  </NuxtLayout>
  <div v-else class="min-h-screen bg-bg-primary px-4 py-12">
    <div class="max-w-3xl mx-auto">
      <CanaryStatement />
      <NuxtLink to="/auth/login" class="inline-block mt-6 text-sm text-text-muted hover:text-text-primary underline">
        {{ t('canary.signIn') }}
      </NuxtLink>
    </div>
  </div>
</template>

<script setup lang="ts">
definePageMeta({
  layout: false,
});

const { t } = useI18n();
const { loggedIn } = useUserSession();

useHead({ title: () => t('canary.pageTitle') });
</script>
