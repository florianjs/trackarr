<template>
  <LaunchPoster v-if="status?.launch" class="min-h-screen" :launch="status.launch" :site="branding?.siteName || 'Trackarr'" @expired="checkOpening">
    <NuxtLink v-if="status.launch.reservations && (status.registrationOpen || status.inviteEnabled)" class="reserve" to="/auth/register">
      {{ t('plugins.reserve') }}
    </NuxtLink>
    <NuxtLink class="enter" to="/auth/login">{{ t('auth.login.signIn') }}</NuxtLink>
  </LaunchPoster>
</template>

<script setup lang="ts">
definePageMeta({ layout: false });
const { t } = useI18n();
const { data: status, refresh } = await useFetch('/api/auth/status');
const { data: branding } = await useSharedFetch<{ siteName: string }>('/api/branding');
useHead({ title: () => status.value?.launch?.title || t('plugins.launch') });
if (!status.value?.launch) await navigateTo('/auth/login', { replace: true });
async function checkOpening() {
  await refresh();
  if (!status.value?.launch) await navigateTo('/auth/login', { replace: true });
}
</script>
