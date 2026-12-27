<template>
  <section class="member-page max-w-2xl mx-auto px-4 sm:px-6 py-8">
    <MemberHeading class="mb-6" icon="ph:robot-duotone" :title="t('mcp.consent.title')" :subtitle="t('mcp.consent.subtitle')" />

    <div class="card">
      <div class="card-body space-y-6">
        <template v-if="request">
          <p class="text-sm text-text-secondary">{{ t('mcp.consent.client', { name: request.clientName }) }}</p>
          <fieldset class="space-y-3">
            <legend class="text-sm font-medium text-text-primary">{{ t('mcp.consent.access') }}</legend>
            <label v-for="scope in request.scopes" :key="scope" class="flex items-start gap-3 text-sm text-text-primary">
              <input v-model="chosenScopes" type="checkbox" :value="scope" class="mt-0.5 size-4 rounded border-border bg-bg-tertiary text-site-tone focus:ring-site-tone" />
              <span>
                <span class="font-medium">{{ t(`mcp.scopes.${scope}.label`) }}</span>
                <span class="block mt-0.5 text-xs text-text-muted">{{ t(`mcp.scopes.${scope}.description`) }}</span>
              </span>
            </label>
          </fieldset>
          <p v-if="message" role="alert" class="text-sm text-error">{{ message }}</p>
          <div class="flex flex-wrap justify-end gap-3">
            <button type="button" class="btn btn-secondary" :disabled="submitting" @click="submit(false)">{{ t('mcp.consent.decline') }}</button>
            <button type="button" class="btn btn-primary" :disabled="submitting || !chosenScopes.length" @click="submit(true)">
              <Icon v-if="submitting" name="ph:circle-notch" class="animate-spin" />
              {{ t('mcp.consent.approve') }}
            </button>
          </div>
        </template>
        <p v-else-if="error" role="alert" class="text-sm text-error">{{ t('mcp.consent.invalid') }}</p>
        <span v-else class="text-xs text-text-muted">{{ t('common.loading') }}</span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
type Scope = 'catalog.read' | 'uploads.read';
type ConsentRequest = { clientName: string; scopes: Scope[] };

const { t } = useI18n();
const route = useRoute();
const requestId = computed(() => typeof route.query.request === 'string' ? route.query.request : '');
const { data: request, error } = await useFetch<ConsentRequest>('/api/mcp/consent', {
  query: { request: requestId },
  server: false,
  watch: [requestId],
});
const chosenScopes = ref<Scope[]>([]);
const submitting = ref(false);
const message = ref<string | null>(null);

watch(request, (value) => {
  chosenScopes.value = value?.scopes.includes('catalog.read') ? ['catalog.read'] : [];
  message.value = null;
}, { immediate: true });

async function submit(approve: boolean) {
  if (!requestId.value) return;
  submitting.value = true;
  message.value = null;
  try {
    const result = await $fetch<{ redirect: string }>('/api/mcp/consent', {
      method: 'POST',
      body: { request: requestId.value, scopes: approve ? chosenScopes.value : [], approve },
    });
    await navigateTo(result.redirect, { external: true });
  } catch {
    message.value = t('mcp.consent.failed');
  } finally {
    submitting.value = false;
  }
}

useHead({ title: () => t('mcp.consent.title') });
</script>
