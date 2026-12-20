<template>
  <div class="min-h-screen bg-bg-primary text-text-primary" :class="{ 'admin-shell': admin }" :data-design="home.design">
    <a
      href="#main"
      class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[70] btn btn-primary"
    >
      {{ t('shell.skip') }}
    </a>

    <ShellFeedback />
    <TrophyToast v-if="user && branding?.trophiesEnabled !== false" :key="user.id" />
    <ShellFrame :home="home" :branding="branding ?? null" @search="paletteOpen = true">
      <template #tools>
        <ClientOnly>
          <span
            v-if="freeleech && !admin"
            class="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-free/15 text-free text-xs font-medium"
            :title="freeleechLabel"
          >
            <Icon name="ph:gift" aria-hidden="true" />
            <span class="hidden sm:inline">{{ freeleechLabel }}</span>
          </span>
        </ClientOnly>

        <ShellTransferMeter
          v-if="user && !admin"
          class="hidden sm:flex"
          :uploaded="transfer?.uploaded ?? user.uploaded"
          :downloaded="transfer?.downloaded ?? user.downloaded"
          :freeleech="Boolean(freeleech)"
          @refresh="refreshStats"
        />

        <ShellUserMenu @logout="handleLogout" />
      </template>

      <div v-if="branding?.demoMode && user" class="flex items-center justify-center gap-2 px-4 py-2 text-sm text-accent bg-accent/10">
        <Icon name="ph:info-bold" class="shrink-0" aria-hidden="true" />
        <span>{{ shoutboxPage ? t('common.demoChat') : t('common.demoDownloads') }}</span>
      </div>
      <ShellNotices v-if="user && !admin" :key="user.id" />
      <ClientOnly>
        <ShellSecurityUpdateBanner />
      </ClientOnly>

      <main
        id="main" class="flex-1 w-full min-w-0"
        :class="admin ? 'max-w-[1580px] px-[var(--gutter)] mx-auto py-6 lg:py-8' : route.path === '/' ? 'showcase-page' : route.path === '/torrents' ? 'max-w-[1780px] px-4 sm:px-6 lg:px-9 2xl:px-12 py-6 lg:py-8 mx-auto' : route.path.startsWith('/upload') ? 'max-w-[1430px] px-4 sm:px-6 lg:px-9 2xl:px-12 pt-6 lg:pt-8 mx-auto' : route.path === '/shoutbox' ? 'p-3 sm:p-5' : memberPage ? 'member-page max-w-[1430px] mx-auto px-4 sm:px-6 lg:px-9 2xl:px-12 py-6 lg:py-8' : 'max-w-[1240px] px-4 sm:px-6 py-6 lg:py-8'"
      >
        <NuxtLink v-if="branding?.demoMode && shoutboxPage" to="/" class="btn btn-secondary">
          {{ t('shell.nav.home') }}
        </NuxtLink>
        <slot v-else />
      </main>

      <footer class="border-t border-border px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-text-muted">
        <div class="flex items-center gap-3">
          <span
            class="[&>p]:inline [&>p]:m-0"
            v-html="branding?.footerText || `© ${new Date().getFullYear()} ${branding?.siteName || 'Trackarr'}`"
          />
          <span v-if="footerTagline" class="text-text-muted/80">{{ footerTagline }}</span>
        </div>
        <div class="flex items-center gap-4">
          <!-- Yellow canary: here while the warrant canary stands, gone otherwise -->
          <NuxtLink
            v-if="canaryAlive"
            to="/canary"
            :title="canaryTitle"
            :aria-label="canaryTitle"
            class="text-yellow-400 hover:text-yellow-300 transition-colors"
          >
            <Icon name="ph:bird-fill" class="block text-lg" />
          </NuxtLink>
          <a
            v-for="link in footerLinks"
            :key="link.url"
            :href="link.url"
            target="_blank"
            rel="noopener noreferrer"
            :title="link.label"
            :aria-label="link.label"
            class="text-text-muted hover:text-text-primary transition-colors"
          >
            <Icon :name="link.icon" class="block text-lg" />
          </a>
        </div>
      </footer>
    </ShellFrame>

    <ShellCommandPalette v-model:open="paletteOpen" />
  </div>
</template>

<script setup lang="ts">
import type { FooterLink } from '~~/shared/utils/footerLinks';
import { isCanaryAlive } from '~~/shared/utils/canary';
import { homeSettingsKey } from '~/utils/home';

const { t, locale } = useI18n();
const { user, clear, fetch } = useUserSession();
const router = useRouter();
const route = useRoute();
// useRoute waits for the page to render, but this guard controls whether it can mount.
const shoutboxPage = computed(() => /^\/(?:admin\/|mod\/)?shoutbox\/?$/.test(router.currentRoute.value.path));
const { active: admin } = useAdminNavigation();
const memberPage = computed(() => /^\/(?:forum|trophies|bounties|users|messages|shop|invites|security|integrations|torrents\/[^/]+)(?:\/|$)/.test(route.path));

const appearance = useAppearance();
const home = computed(() => ({ ...appearance.value.home, design: 'cinema' as const }));
provide(homeSettingsKey, home);
const paletteOpen = ref(false);

// ---------------------------------------------------------------------------
// Global freeleech. Reloaded when the user changes (sign in/out) and every
// 5 minutes; the end date is checked locally so it disappears on time.
// ---------------------------------------------------------------------------
type FreeleechBanner = { active: boolean; until: string | null };
const freeleechState = ref<FreeleechBanner | null>(null);
const freeleechNow = ref(Date.now());
const freeleech = computed(() => {
  const state = freeleechState.value;
  if (!state) return null;
  const active = isFreeleechActive(
    { enabled: state.active, until: state.until },
    new Date(freeleechNow.value)
  );
  return active ? state : null;
});
const freeleechLabel = computed(() => {
  if (!freeleech.value?.until) return t('shell.freeleech.pill');
  const time = new Date(freeleech.value.until).toLocaleString(locale.value, {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  return t('shell.freeleech.until', { time });
});
async function loadFreeleech() {
  if (!user.value) {
    freeleechState.value = null;
    return;
  }
  freeleechState.value = await $fetch<FreeleechBanner>('/api/freeleech').catch(
    () => null
  );
}
let freeleechPoll: ReturnType<typeof setInterval> | undefined;
let freeleechTick: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  watch(() => user.value?.id, loadFreeleech, { immediate: true });
  freeleechPoll = setInterval(loadFreeleech, 5 * 60 * 1000);
  freeleechTick = setInterval(() => (freeleechNow.value = Date.now()), 30 * 1000);
});
onUnmounted(() => {
  clearInterval(freeleechPoll);
  clearInterval(freeleechTick);
});

// ---------------------------------------------------------------------------
// Branding, title and favicon
// ---------------------------------------------------------------------------
const { data: branding } = await useSharedFetch<{
  siteName: string;
  siteLogo: string;
  siteLogoImage: string | null;
  siteFavicon: string | null;
  siteSubtitle: string | null;
  siteNameColor: string | null;
  siteNameBold: boolean | undefined;
  authTitle: string | null;
  authSubtitle: string | null;
  footerText: string | null;
  pageTitleSuffix: string | null;
  footerLinks?: FooterLink[];
  footerTagline?: string | null;
  trophiesEnabled?: boolean;
  demoMode?: boolean;
  shoutboxEnabled?: boolean;
  canaryValidUntil?: string | null;
}>('/api/branding');

// Warrant canary (/canary): the bird shows only while the statement stands.
// Checked after mount, against the reader's clock: the server render and a
// page left open for days must not disagree with it. While the bird shows,
// the server is asked again now and then: a canary withdrawn by an admin
// must leave the pages that are already open.
const canaryNow = useCanaryClock(() =>
  branding.value?.canaryValidUntil ? refreshNuxtData('shared:/api/branding') : undefined
);
const canaryAlive = computed(
  () => canaryNow.value !== null && isCanaryAlive(branding.value?.canaryValidUntil, canaryNow.value)
);
const canaryTitle = computed(() =>
  branding.value?.canaryValidUntil
    ? t('canary.birdAlt', { date: formatDate(branding.value.canaryValidUntil) })
    : ''
);

// Footer links and tagline are editable by admins (Admin > Branding)
const footerLinks = computed(
  () => branding.value?.footerLinks ?? DEFAULT_FOOTER_LINKS
);
const footerTagline = computed(() => {
  const tagline = branding.value?.footerTagline;
  return tagline === null || tagline === undefined
    ? t('layout.p2pProtocol')
    : tagline;
});

useHead({
  titleTemplate: computed(() => {
    const suffix =
      branding.value?.pageTitleSuffix ||
      `- ${branding.value?.siteName?.replace(/<[^>]*>/g, '') || 'TRACKARR'}`;
    return (title?: string) =>
      title ? `${title} ${suffix}` : suffix.replace(/^- /, '');
  }),
  link: [
    {
      rel: 'icon',
      type: computed(() => {
        const url = branding.value?.siteFavicon;
        if (!url) return 'image/svg+xml';
        if (url.endsWith('.svg')) return 'image/svg+xml';
        if (url.endsWith('.png')) return 'image/png';
        if (url.endsWith('.webp')) return 'image/webp';
        return 'image/x-icon';
      }),
      href: computed(() => branding.value?.siteFavicon || '/favicon.svg'),
    },
    // Fallback for browsers without SVG favicons, and the home screen icon
    { rel: 'alternate icon', href: '/favicon.ico', sizes: 'any' },
    { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
  ],
});

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------
// Live upload/download for the meter: the sealed session only holds the
// values from sign-in, so read them from the database
// The auth middleware reads the same endpoint when a page opens: its answer
// is reused instead of asking twice (app/composables/useAuthStatus.ts)
const authStatus = useAuthStatus();
const transfer = ref<{ uploaded: number; downloaded: number } | null>(
  authStatus.value?.transfer ?? null
);
async function refreshStats() {
  const status = await $fetch<{ user: { uploaded: number; downloaded: number } | null }>(
    '/api/auth/status'
  ).catch(() => null);
  transfer.value = status?.user
    ? { uploaded: status.user.uploaded, downloaded: status.user.downloaded }
    : null;
  await fetch();
}
let transferPoll: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  const fresh = authStatus.value && Date.now() - authStatus.value.at < 60_000;
  if (!fresh) refreshStats();
  transferPoll = setInterval(refreshStats, 5 * 60 * 1000);
});
onUnmounted(() => clearInterval(transferPoll));

// Unread private messages (sidebar badge): every minute and on navigation
const { refresh: refreshUnread } = useUnreadMessages();
let unreadPoll: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  refreshUnread();
  unreadPoll = setInterval(refreshUnread, 60 * 1000);
});
onUnmounted(() => clearInterval(unreadPoll));
watch(() => route.path, () => import.meta.client && refreshUnread());

async function handleLogout() {
  await clear();
  clearNuxtData(['member-notices', 'catalog-presets']);
  router.push('/auth/login');
}
</script>
