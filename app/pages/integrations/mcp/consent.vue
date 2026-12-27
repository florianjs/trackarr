<template>
  <main class="min-h-screen bg-bg-primary px-4 py-8 text-text-primary sm:py-12">
    <div class="mx-auto w-full max-w-lg space-y-5">
      <header class="flex flex-col items-center gap-2 text-center">
        <AuthShellLogo :branding="branding" />
        <p class="break-words text-lg font-semibold">{{ siteName }}</p>
        <p class="break-all text-xs text-text-muted">{{ request?.siteHost ?? fallbackHost }}</p>
      </header>

      <section class="card">
        <div class="card-body space-y-4">
          <h1 class="text-xl font-semibold">{{ t(titleKey) }}</h1>
          <template v-if="request">
            <p class="text-sm text-text-secondary">{{ t('mcp.consent.client', { name: request.clientName, site: siteName }) }}</p>
            <p class="text-xs text-text-muted">{{ t('mcp.consent.subtitle') }}</p>
            <fieldset v-if="request.scopes.length" class="space-y-2">
              <legend class="mb-1 text-sm font-medium">{{ t('mcp.consent.access') }}</legend>
              <McpScopePicker v-model="chosenScopes" :available="request.scopes" :disabled="submitting" />
            </fieldset>
            <p v-else class="text-sm text-text-secondary">{{ t('mcp.consent.unavailable') }}</p>
            <p v-if="chosenScopes.includes('import.download')" role="status" class="rounded-lg bg-warning/10 p-3 text-sm text-text-secondary">
              {{ t('mcp.consent.announcePasskey') }}
            </p>
            <p v-if="message" role="alert" class="text-sm text-error">{{ message }}</p>
            <div class="flex flex-wrap justify-end gap-2">
              <button type="button" class="btn btn-secondary" :disabled="submitting" @click="submit(false)">{{ t('mcp.consent.decline') }}</button>
              <button v-if="request.scopes.length" type="button" class="btn btn-primary" :disabled="submitting || !chosenScopes.length" @click="submit(true)">
                <Icon v-if="submitting" name="ph:circle-notch" class="animate-spin" />
                {{ t('mcp.consent.approve') }}
              </button>
            </div>
          </template>
          <p v-else-if="error" role="alert" class="text-sm text-error">{{ t('mcp.consent.invalid') }}</p>
          <span v-else class="text-xs text-text-muted">{{ t('common.loading') }}</span>
        </div>
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
import { plainBrandingText, type AuthBranding } from '~/utils/authBranding';
import type { McpScope } from '~~/shared/utils/mcp';

definePageMeta({ layout: false });
type ConsentRequest = { clientName: string; siteHost: string; scopes: McpScope[]; review: string };

const { t } = useI18n();
const route = useRoute();
const fallbackHost = useRequestURL().host;
const { data: branding } = await useSharedFetch<AuthBranding>('/api/branding');
const siteName = computed(() => plainBrandingText(branding.value?.siteName) || 'Trackarr');
const requestId = computed(() => typeof route.query.request === 'string' ? route.query.request : '');
const { data: request, error, refresh } = await useFetch<ConsentRequest>('/api/mcp/consent', {
  query: { request: requestId },
  server: false,
  watch: [requestId],
});
const titleKey = 'mcp.consent.restTitle';
const chosenScopes = ref<McpScope[]>([]);
const submitting = ref(false);
const message = ref<string | null>(null);

watch(request, (value) => {
  chosenScopes.value = value?.scopes.includes('catalog.read') ? ['catalog.read'] : [];
  message.value = null;
}, { immediate: true });

async function submit(approve: boolean) {
  if (!requestId.value || !request.value) return;
  submitting.value = true;
  message.value = null;
  try {
    const result = await $fetch<{ redirect: string }>('/api/mcp/consent', {
      method: 'POST',
      body: {
        request: requestId.value, review: request.value.review,
        scopes: approve ? chosenScopes.value : [], approve,
      },
    });
    await navigateTo(result.redirect, { external: true });
  } catch (error) {
    if ((error as { data?: { data?: { code?: string } } }).data?.data?.code === 'consent_session_changed') {
      await refresh();
      await nextTick();
      message.value = t('mcp.consent.sessionChanged');
    } else {
      message.value = t('mcp.consent.failed');
    }
  } finally {
    submitting.value = false;
  }
}

useHead({ title: () => t(titleKey) + ' · ' + siteName.value });
</script>
