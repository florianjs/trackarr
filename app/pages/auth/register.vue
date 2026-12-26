<template>
  <AuthShell>
    <div v-if="opens" class="card p-6 text-center">
      <Icon name="ph:check-circle" class="text-4xl text-seed" />
      <h2 class="mt-3 text-xl font-semibold">{{ t('plugins.reserved') }}</h2>
      <p class="mt-2 text-sm text-text-secondary">{{ t('plugins.wait') }}</p>
      <PluginClock :ends-at="opens" @expired="router.push('/auth/login')" />
      <NuxtLink class="btn btn-secondary mt-6" to="/launch">{{ t('plugins.launch') }}</NuxtLink>
    </div>
    <!-- Registration Closed -->
    <div
      v-else-if="
        !status?.registrationOpen &&
        !status?.inviteEnabled &&
        !status?.needsSetup
      "
      class="bg-bg-secondary border border-border rounded-lg p-6 text-center"
    >
      <Icon
        name="ph:lock-simple"
        class="text-4xl text-text-muted mx-auto mb-4"
      />
      <h2 class="text-lg font-semibold mb-2">{{ t('auth.register.closedTitle') }}</h2>
      <p class="text-text-muted text-sm mb-6">
        {{ t('auth.register.closedText') }}
      </p>
      <NuxtLink
        to="/auth/login"
        class="inline-block bg-white text-black font-medium px-6 py-2 rounded hover:bg-gray-200 transition-colors"
      >
        {{ t('auth.login.signIn') }}
      </NuxtLink>
    </div>

    <!-- Register Form -->
    <div v-else class="bg-bg-secondary border border-border rounded-lg p-6">
      <h2 class="text-lg font-semibold mb-6">
        {{
          status?.launch ? t('plugins.reserve') : status?.needsSetup
            ? t('auth.register.createAdminAccount')
            : !status?.registrationOpen && status?.inviteEnabled
              ? t('auth.register.inviteOnlyTitle')
              : t('auth.register.createAccount')
        }}
      </h2>

      <div
        v-if="status?.needsSetup"
        class="mb-6 p-3 bg-amber-500/10 border border-amber-500/20 rounded"
      >
        <p class="text-amber-400 text-sm">
          <Icon name="ph:warning" class="inline-block align-[-2px] me-1" />
          {{ t('auth.register.firstAccountWarning') }}
        </p>
      </div>

      <p v-if="status?.launch" class="mb-4 text-sm">{{ t('plugins.wait') }}</p>
      <!-- ZKE Warning -->
      <div class="mb-6 p-3 bg-red-500/10 border border-red-500/20 rounded">
        <p class="text-red-400 text-sm">
          <Icon name="ph:shield-warning" class="inline-block align-[-2px] me-1" />
          <strong>{{ t('auth.register.zkeTitle') }}</strong>
          {{ t('auth.register.zkeText') }}
        </p>
      </div>

      <!-- Paid registration -->
      <div
        v-if="paidInfo?.enabled && !status?.needsSetup"
        class="mb-6 p-3 bg-accent/10 border border-accent/20 rounded text-sm"
      >
        <p class="text-text-primary">
          <Icon name="ph:currency-circle-dollar" class="inline-block align-[-2px] me-1" />
          {{ t('payments.register.notice', { prices: priceList }) }}
        </p>
        <p class="text-text-muted mt-1">
          {{ t('payments.register.unlock', { days: paidInfo.pendingDays }) }}
        </p>
        <p v-if="status?.inviteEnabled && !paidInfo.invitesPay" class="text-text-muted mt-1">
          {{ t('payments.register.inviteFree') }}
        </p>
      </div>

      <form @submit.prevent="handleRegister" class="space-y-4">
        <!-- Invite Code (Required if registration closed) -->
        <div v-if="status?.inviteEnabled">
          <label
            for="inviteCode"
            class="block text-xs font-medium text-text-muted uppercase tracking-wider mb-2"
          >
            {{ t('auth.register.inviteCode') }}
            <span
              v-if="status?.registrationOpen"
              class="text-text-muted/50 normal-case tracking-normal ms-1"
            >
              ({{ t('common.optional') }})
            </span>
          </label>
          <input
            id="inviteCode"
            v-model="form.inviteCode"
            type="text"
            :required="!status?.registrationOpen"
            class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white transition-colors font-mono"
            :placeholder="t('auth.register.inviteCodePlaceholder')"
          />
        </div>

        <div>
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
            :placeholder="t('auth.register.usernamePlaceholder')"
            :aria-invalid="reserved"
            :aria-describedby="reserved ? 'reserved-name' : undefined"
          />
          <p v-if="reserved" id="reserved-name" role="alert" class="mt-2 text-sm text-red-400">{{ t('auth.register.errors.reserved') }}</p>
        </div>

        <div>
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
            autocomplete="new-password"
            class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white transition-colors"
            :placeholder="t('auth.register.passwordPlaceholder')"
          />
        </div>

        <div>
          <label
            for="confirmPassword"
            class="block text-xs font-medium text-text-muted uppercase tracking-wider mb-2"
          >
            {{ t('auth.register.confirmPassword') }}
          </label>
          <input
            id="confirmPassword"
            v-model="form.confirmPassword"
            type="password"
            required
            autocomplete="new-password"
            class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white transition-colors"
            :placeholder="t('auth.register.confirmPasswordPlaceholder')"
          />
        </div>

        <!-- Panic Password (First Admin Only) -->
        <div
          v-if="status?.needsSetup"
          class="pt-4 mt-4 border-t border-border"
        >
          <div
            class="mb-4 p-3 bg-red-500/10 border border-red-500/20 rounded"
          >
            <p class="text-red-400 text-sm">
              <Icon name="ph:shield-warning" class="inline-block align-[-2px] me-1" />
              {{ t('auth.register.panicWarning') }}
            </p>
          </div>

          <div class="mb-4">
            <label
              for="panicPassword"
              class="block text-xs font-medium text-text-muted uppercase tracking-wider mb-2"
            >
              {{ t('auth.register.panicPassword') }}
            </label>
            <input
              id="panicPassword"
              v-model="form.panicPassword"
              type="password"
              required
              class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white transition-colors"
              :placeholder="t('auth.register.panicPasswordPlaceholder')"
            />
          </div>

          <div>
            <label
              for="confirmPanicPassword"
              class="block text-xs font-medium text-text-muted uppercase tracking-wider mb-2"
            >
              {{ t('auth.register.confirmPanicPassword') }}
            </label>
            <input
              id="confirmPanicPassword"
              v-model="form.confirmPanicPassword"
              type="password"
              required
              class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white transition-colors"
              :placeholder="t('auth.register.confirmPanicPasswordPlaceholder')"
            />
          </div>
        </div>

        <div v-if="error" class="text-red-400 text-sm">
          {{ error }}
        </div>

        <!-- Status indicator for PoW and ZKE processing -->
        <div v-if="authStatus" class="space-y-2">
          <div class="text-text-muted text-xs flex items-center gap-2">
            <Icon name="ph:spinner" class="animate-spin" />
            {{ authStatus }}
          </div>
          <!-- PoW Progress Bar -->
          <div
            v-if="powProgress > 0"
            class="w-full bg-bg-tertiary rounded-full h-1"
          >
            <div
              class="bg-white h-1 rounded-full transition-all duration-300"
              :style="{ width: `${Math.min(powProgress, 100)}%` }"
            />
          </div>
        </div>

        <button
          type="submit"
          :disabled="loading"
          class="w-full bg-white text-black font-medium py-2.5 rounded hover:bg-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <span v-if="loading">{{ t('auth.register.creatingAccount') }}</span>
          <span v-else>{{
            status?.needsSetup
              ? t('auth.register.createAdminAccount')
              : status?.launch ? t('plugins.reserve') : t('auth.register.createAccount')
          }}</span>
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
        v-if="!status?.needsSetup"
        class="mt-6 pt-6 border-t border-border text-center"
      >
        <p class="text-text-muted text-sm">
          {{ t('auth.register.haveAccount') }}
          <NuxtLink
            to="/auth/login"
            class="text-white hover:underline font-medium"
          >
            {{ t('auth.register.signInLink') }}
          </NuxtLink>
        </p>
      </div>
    </div>
  </AuthShell>
</template>

<script setup lang="ts">
import { isReservedUsername } from '~~/shared/utils/userModeration';
import { generateCredentials, solvePoW } from '~/utils/crypto';

definePageMeta({
  layout: false,
});

const { t } = useI18n();
const { fetch: fetchSession } = useUserSession();
const router = useRouter();
const opens = ref('');

const { data: status } = await useFetch('/api/auth/status');
const { data: paidInfo } = await useFetch('/api/payment/info');
const priceList = computed(() =>
  (paidInfo.value?.options ?? [])
    .map((o: { price: string; currency: string }) => `${o.price} ${o.currency.toUpperCase()}`)
    .join(' / ')
);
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
  confirmPassword: '',
  hpot_field: '',
  panicPassword: '',
  confirmPanicPassword: '',
  inviteCode: '',
});

const reserved = computed(() => isReservedUsername(form.username, status.value?.needsSetup === true));
const error = ref('');
const loading = ref(false);
const authStatus = ref('');
const powProgress = ref(0);

async function handleRegister() {
  error.value = '';
  authStatus.value = '';
  powProgress.value = 0;

  if (reserved.value) return;
  if (form.password !== form.confirmPassword) {
    error.value = t('auth.register.errors.passwordMismatch');
    return;
  }

  if (form.password.length < 8) {
    error.value = t('auth.register.errors.passwordTooShort');
    return;
  }

  // Panic password validation for first admin
  if (status.value?.needsSetup) {
    if (form.panicPassword !== form.confirmPanicPassword) {
      error.value = t('auth.register.errors.panicMismatch');
      return;
    }
    if (form.panicPassword.length < 12) {
      error.value = t('auth.register.errors.panicTooShort');
      return;
    }
  }

  loading.value = true;

  try {
    // Step 1: Get PoW challenge
    authStatus.value = t('auth.status.gettingChallenge');
    const powChallenge = await $fetch<{
      challenge: string;
      difficulty: number;
    }>('/api/auth/pow');

    // Step 2: Solve Proof of Work (anti-abuse)
    authStatus.value = t('auth.status.solvingPow');
    const powSolution = await solvePoW(
      powChallenge.challenge,
      powChallenge.difficulty,
      (hashes) => {
        // Estimate progress based on expected hashes (2^difficulty on average)
        const expectedHashes = Math.pow(2, powChallenge.difficulty);
        powProgress.value = Math.min((hashes / expectedHashes) * 100, 95);
      }
    );
    powProgress.value = 100;

    // Step 3: Generate ZKE credentials client-side
    authStatus.value = t('auth.status.generatingCredentials');
    const credentials = await generateCredentials(form.password);

    // Step 4: Register (password never sent to server)
    authStatus.value = t('auth.register.creatingAccount');
    const result = await $fetch('/api/auth/register', {
      method: 'POST',
      body: {
        username: form.username,
        authSalt: credentials.salt,
        authVerifier: credentials.verifier,
        hpot_field: form.hpot_field,
        powChallenge: powSolution.challenge,
        powNonce: powSolution.nonce,
        powHash: powSolution.hash,
        inviteCode: form.inviteCode,
        ...(status.value?.needsSetup && { panicPassword: form.panicPassword }),
      },
    });

    if (!result.user && result.reservedUntil) {
      opens.value = new Date(result.reservedUntil).toISOString();
      return;
    }
    // Refresh session and redirect
    await fetchSession();
    // Paid registration: locked until the payment is confirmed
    router.push(result.user?.paymentPending ? '/auth/payment' : '/');
  } catch (err: any) {
    error.value = err.data?.data?.code === 'STAFF_VPN' ? t('plugins.vpn') : err.data?.message || t('auth.register.failed');
  } finally {
    loading.value = false;
    authStatus.value = '';
    powProgress.value = 0;
  }
}
</script>
