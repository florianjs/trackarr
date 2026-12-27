<template>
  <AuthShell>
    <div
      v-if="!status?.registrationOpen && !status?.needsSetup"
      class="mb-6 p-3 bg-blue-500/10 border border-blue-500/20 rounded flex items-start gap-3"
    >
      <Icon name="ph:info" class="text-blue-400 text-lg mt-0.5 shrink-0" />
      <p class="text-blue-400 text-xs leading-relaxed">
        {{ t('auth.login.registrationsClosed') }}
      </p>
    </div>

    <NuxtLink v-if="status?.launch" class="block mb-5 text-center underline" to="/launch">{{ t('plugins.launch') }}</NuxtLink>
    <form @submit.prevent="handleLogin" class="space-y-4">
      <!-- Hidden during the code step; what was typed stays in `form` -->
      <div v-if="!codeStep">
        <label
          for="username"
          class="block text-xs font-medium text-text-muted uppercase tracking-wider mb-2"
        >
          {{ t('common.username') }}
        </label>
        <input
          id="username"
          v-model="form.username"
          type="text"
          required
          autocomplete="username"
          class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white transition-colors"
          :placeholder="t('auth.usernamePlaceholder')"
        />
      </div>

      <div v-if="!codeStep">
        <label
          for="password"
          class="block text-xs font-medium text-text-muted uppercase tracking-wider mb-2"
        >
          {{ t('common.password') }}
        </label>
        <input
          id="password"
          v-model="form.password"
          type="password"
          required
          autocomplete="current-password"
          class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white transition-colors"
          :placeholder="t('auth.passwordPlaceholder')"
        />
      </div>

      <!-- Two-factor: asked by the server once the password is proven -->
      <div v-if="codeStep">
        <label
          for="code"
          class="block text-xs font-medium text-text-muted uppercase tracking-wider mb-2"
        >
          {{ t('twofactor.login.codeLabel') }}
        </label>
        <input
          id="code"
          ref="codeInput"
          v-model="code"
          type="text"
          required
          maxlength="32"
          autocomplete="one-time-code"
          autocapitalize="characters"
          spellcheck="false"
          class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm font-mono tracking-widest focus:outline-none focus:border-white transition-colors"
          placeholder="123456"
        />
        <p class="text-text-muted text-xs mt-2 leading-relaxed">
          {{ t('twofactor.login.hint') }}
        </p>
      </div>

      <div v-if="error" class="text-danger text-sm">
        {{ error }}
      </div>

      <!-- Status indicator for ZKE challenge processing -->
      <div
        v-if="authStatus"
        class="text-text-muted text-xs flex items-center gap-2"
      >
        <Icon name="ph:spinner" class="animate-spin" />
        {{ authStatus }}
      </div>

      <button
        type="submit"
        :disabled="loading"
        class="w-full bg-white text-black font-medium py-2.5 rounded hover:bg-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <span v-if="loading">{{ t('auth.login.signingIn') }}</span>
        <span v-else>{{ codeStep ? t('twofactor.login.verify') : t('auth.login.signIn') }}</span>
      </button>
      <button
        v-if="codeStep"
        type="button"
        :disabled="loading"
        class="w-full text-text-muted text-sm hover:text-white transition-colors disabled:opacity-50"
        @click="backToPassword"
      >
        {{ t('twofactor.login.back') }}
      </button>
      <!-- Honeypot: invisible to people, filled by bots (server/utils/honeypot.ts) -->
      <div class="sr-only" aria-hidden="true">
        <input
          v-model="form.hpot_field"
          type="text"
          name="hpot_field"
          tabindex="-1"
          autocomplete="off"
        />
      </div>
    </form>

    <div
      v-if="status?.registrationOpen && (!status.launch || status.launch.reservations)"
      class="mt-6 pt-6 border-t border-border text-center"
    >
      <p class="text-text-muted text-sm">
        {{ t('auth.login.noAccount') }}
        <NuxtLink
          to="/auth/register"
          class="text-white hover:underline font-medium"
        >
          {{ t('auth.login.createOne') }}
        </NuxtLink>
      </p>
    </div>
  </AuthShell>
</template>

<script setup lang="ts">
import { deriveLoginVerifier } from '~/utils/crypto';
import { loginTwoFactorState } from '~~/shared/utils/twoFactor';

definePageMeta({
  layout: false,
});

const { t } = useI18n();
const { fetch: fetchSession } = useUserSession();
const router = useRouter();
const route = useRoute();

const { data: status } = await useFetch('/api/auth/status');
const { data: branding } = await useSharedFetch<{
  siteName: string;
  siteLogo: string;
  siteLogoImage: string | null;
  siteFavicon: string | null;
  authTitle: string | null;
  authSubtitle: string | null;
}>('/api/branding');

// Set dynamic favicon
useHead({
  link: computed(() => siteIcons(branding.value?.siteFavicon)),
});

const form = reactive({
  username: '',
  password: '',
  hpot_field: '',
});

const error = ref('');
const loading = ref(false);
const authStatus = ref('');

// Two-factor: the server asks for a code only once the password is proven.
// The form is then sent again from the start (the challenge is single use),
// with the code.
const codeStep = ref(false);
const code = ref('');
const codeInput = ref<HTMLInputElement | null>(null);

function backToPassword() {
  codeStep.value = false;
  code.value = '';
  error.value = '';
}

async function handleLogin() {
  error.value = '';
  loading.value = true;
  authStatus.value = '';

  try {
    // Step 1: Get challenge and salt from server
    authStatus.value = t('auth.status.fetchingChallenge');
    const challengeData = await $fetch<{ salt: string; challenge: string }>(
      '/api/auth/challenge',
      { query: { username: form.username } }
    );

    // Step 2: Derive the verifier client-side
    authStatus.value = t('auth.status.generatingProof');
    const verifier = await deriveLoginVerifier(form.password, challengeData.salt);

    // Step 3: Send the verifier (the password never leaves the browser)
    authStatus.value = t('auth.status.authenticating');
    await $fetch('/api/auth/login', {
      method: 'POST',
      body: {
        username: form.username,
        challenge: challengeData.challenge,
        verifier,
        code: codeStep.value ? code.value.trim() : undefined,
        hpot_field: form.hpot_field,
      },
    });

    // Refresh session and redirect
    await fetchSession();
    const request = route.query.mcpRequest;
    if (typeof request === 'string' && /^[A-Za-z0-9_-]{20,128}$/.test(request)) {
      await router.push({ path: '/integrations/mcp/consent', query: { request } });
    } else {
      await router.push('/');
    }
  } catch (err: any) {
    if (err.data?.data?.code === 'STAFF_VPN') {
      error.value = t('plugins.vpn');
      return;
    }
    if (err.data?.data?.code === 'PRE_LAUNCH') {
      await navigateTo('/launch');
      return;
    }
    const twoFactor = loginTwoFactorState(err);
    if (twoFactor) {
      // 'required': the password was right, show the code field (no error).
      // 'invalid': wrong or already used code, ask for the next one.
      error.value = twoFactor === 'invalid' ? t('twofactor.login.wrongCode') : '';
      codeStep.value = true;
      code.value = '';
      await nextTick();
      codeInput.value?.focus();
    } else {
      error.value = err.data?.message || t('auth.login.failed');
    }
  } finally {
    loading.value = false;
    authStatus.value = '';
  }
}
</script>
