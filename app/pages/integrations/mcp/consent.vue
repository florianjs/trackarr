<template>
  <main class="consent">
    <div class="absolute end-4 top-4"><LanguageSwitcher /></div>
    <div class="sheet">
      <template v-if="request">
        <div class="link" aria-hidden="true">
          <McpAppMark :name="request.clientName" large />
          <span class="wire"><span><Icon name="ph:plugs-connected" class="block" /></span></span>
          <span class="site"><AuthShellLogo :branding="branding" /></span>
        </div>
        <h1>{{ t('mcp.consent.heading', { name: request.clientName, site: siteName }) }}</h1>
        <p class="account">
          <UserAvatar :name="request.account" size="sm" />
          <span class="min-w-0 break-words">{{ t('mcp.consent.account', { name: request.account }) }}</span>
        </p>

        <McpCaution v-if="request.surface === 'mcp'" heading="h2" class="mt-6" />

        <template v-if="request.scopes.length">
          <h2 id="consent-access">{{ t('mcp.consent.choose') }}</h2>
          <McpScopePicker v-model="chosenScopes" role="group" aria-labelledby="consent-access" :available="request.scopes" :disabled="submitting" />
          <ul class="facts">
            <li><Icon name="ph:shield-check" />{{ t('mcp.consent.never') }}</li>
            <li><Icon name="ph:clock-countdown" />{{ t('mcp.consent.duration') }}</li>
          </ul>
          <p v-if="chosenScopes.includes('import.download')" role="status" class="mt-4 flex items-start gap-2 text-sm text-warning">
            <Icon name="ph:warning" class="mt-0.5 shrink-0" />{{ t('mcp.consent.announcePasskey') }}
          </p>
        </template>
        <p v-else class="mt-6 text-sm text-text-secondary">{{ t('mcp.consent.unavailable') }}</p>

        <p v-if="message" role="alert" class="mt-5 flex items-start gap-2 text-sm text-error"><Icon name="ph:warning-circle" class="mt-0.5 shrink-0" />{{ message }}</p>
        <div class="actions">
          <button v-if="request.scopes.length" type="button" class="btn btn-primary" :disabled="submitting || !chosenScopes.length" @click="submit(true)">
            <Icon v-if="submitting" name="ph:circle-notch" class="animate-spin" />
            {{ t('mcp.consent.approve') }}
          </button>
          <button type="button" class="btn btn-secondary" :disabled="submitting" @click="submit(false)">{{ t('mcp.consent.decline') }}</button>
        </div>
        <p v-if="request.returnHost" class="mt-4 text-center text-xs text-text-muted">{{ t('mcp.consent.returnTo', { host: request.returnHost }) }}</p>
        <p v-else class="mt-4 text-center text-xs text-text-muted">{{ t('mcp.consent.returnToTerminal') }}</p>
      </template>

      <div v-else-if="error" class="py-6 text-center">
        <Icon name="ph:link-break" class="mx-auto mb-4 block text-4xl text-text-muted" />
        <h1 role="alert">{{ t('mcp.consent.invalid') }}</h1>
        <p class="mt-3 text-sm text-text-secondary">{{ t('mcp.consent.invalidHint') }}</p>
        <NuxtLink to="/integrations" class="btn btn-secondary mt-6">{{ t('mcp.consent.manage') }}</NuxtLink>
      </div>
      <p v-else class="py-16 text-center text-sm text-text-muted" role="status">{{ t('common.loading') }}</p>
    </div>
    <p class="mt-5 break-all text-center text-xs text-text-muted">{{ request?.siteHost ?? fallbackHost }}</p>
  </main>
</template>

<script setup lang="ts">
import { plainBrandingText, type AuthBranding } from '~/utils/authBranding';
import type { McpScope } from '~~/shared/utils/mcp';

definePageMeta({ layout: false });
type ConsentRequest = { clientName: string; siteHost: string; scopes: McpScope[]; surface: 'rest' | 'mcp'; review: string; account: string; returnHost: string | null };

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

useHead({ title: () => t(request.value?.surface === 'mcp' ? 'mcp.consent.title' : 'mcp.consent.restTitle') + ' · ' + siteName.value });
</script>

<style scoped>
.consent { position:relative; min-height:100vh; min-height:100dvh; display:flex; flex-direction:column; justify-content:center; padding:72px 16px 32px; background:rgb(var(--bg)); color:rgb(var(--ink)) }
.sheet { width:100%; max-width:480px; margin-inline:auto; padding:32px; background:rgb(var(--surface)); border:1px solid rgb(var(--line)); border-radius:calc(var(--room-radius,12px) + 6px) }
.link { display:flex; align-items:center; justify-content:center; margin-bottom:22px }
.wire { position:relative; display:grid; place-items:center; width:88px; color:var(--site-tone,rgb(var(--ink))); font-size:20px }
.wire::before { content:""; position:absolute; inset-inline:6px; top:50%; border-top:2px dotted rgb(var(--line-strong)) }
.wire > span { position:relative; padding:0 8px; background:rgb(var(--surface)) }
.site { display:grid; place-items:center; width:64px; height:64px; border-radius:18px; border:1px solid rgb(var(--line)); overflow:hidden }
.site :deep(> *) { margin:0; max-width:44px; max-height:44px }
h1 { font:600 23px/1.28 var(--display,var(--font-heading)); letter-spacing:-.025em; text-align:center; text-wrap:balance; overflow-wrap:anywhere }
h2 { font-size:14px; font-weight:600; margin:26px 0 10px }
.account { display:flex; align-items:center; justify-content:center; gap:9px; margin-top:12px; font-size:13px; color:rgb(var(--ink-2)) }
.facts { display:grid; gap:9px; margin-top:18px; font-size:13px; line-height:1.5; color:rgb(var(--ink-2)) }
.facts li { display:flex; gap:10px }
.facts .iconify { flex:none; margin-top:1px; font-size:18px; color:rgb(var(--seed)) }
.actions { display:grid; gap:9px; margin-top:26px }
.actions .btn { justify-content:center; min-height:44px }
@media (max-width:480px) { .consent { padding-inline:10px } .sheet { padding:26px 18px } }
</style>
