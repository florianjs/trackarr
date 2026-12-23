<template>
  <div ref="root" class="relative">
    <button
      type="button"
      class="flex items-center gap-2 ps-1 pe-2 py-1 rounded btn-ghost"
      :aria-expanded="open"
      aria-haspopup="menu"
      :aria-label="t('shell.user.open')"
      @click="toggle"
    >
      <span class="relative">
      <span class="w-7 h-7 rounded-full bg-bg-tertiary border border-border overflow-hidden flex items-center justify-center">
        <img v-if="avatarUrl" :src="avatarUrl" alt="" class="w-full h-full object-cover" />
        <Icon v-else name="ph:user" class="text-text-muted" />
      </span>
        <AvatarRing v-if="frame" :value="frame" class="absolute -inset-[20%]" />
      </span>
      <span class="hidden sm:block text-sm font-medium text-text-primary max-w-[10rem] truncate"><MemberName :value="color">{{ user?.username }}</MemberName></span>
      <Icon name="ph:caret-down" class="text-xs text-text-muted" aria-hidden="true" />
    </button>

    <Transition
      enter-active-class="transition duration-100 ease-out"
      enter-from-class="opacity-0 -translate-y-1"
      leave-active-class="transition duration-75 ease-in"
      leave-to-class="opacity-0 -translate-y-1"
    >
      <div
        v-if="open"
        class="absolute end-0 top-full mt-2 w-72 card shadow-lg shadow-scrim/10 overflow-hidden z-50"
        role="menu"
      >
        <div class="px-4 py-3 border-b border-border">
          <p class="text-sm font-medium truncate">{{ user?.username }}</p>
          <p v-if="user?.isAdmin || user?.isModerator" class="text-xs text-text-muted">
            {{ user?.isAdmin ? t('common.admin') : t('common.moderator') }}
          </p>
        </div>

        <!-- Passkey: needed for torrent clients, copy it in one click -->
        <div class="px-4 py-3 border-b border-border">
          <p class="text-xs text-text-muted mb-1">{{ t('shell.user.passkey') }}</p>
          <div class="flex items-center gap-2">
            <code class="num text-xs text-text-secondary truncate flex-1">{{ passkey ?? '…' }}</code>
            <button
              type="button"
              class="p-1 rounded btn-ghost shrink-0"
              :disabled="!passkey"
              :title="copied ? t('shell.user.copied') : t('shell.user.copy')"
              :aria-label="t('shell.user.copy')"
              @click="copyPasskey"
            >
              <Icon :name="copied ? 'ph:check' : 'ph:copy'" class="block text-sm" />
            </button>
          </div>
        </div>

        <div v-if="entries.length" class="py-1 border-b border-border">
          <ShellMenuLink
            v-for="item in entries"
            :key="item.id"
            :item="item"
            class="flex items-center gap-2 px-4 py-2 text-sm text-text-secondary hover:text-text-primary hover:bg-bg-hover"
            role="menuitem"
            @click="open = false"
          >
            <Icon :name="item.icon" class="text-text-muted" /><span class="truncate">{{ item.text }}</span>
            <span v-if="item.id === 'shop' && points !== null" class="ms-auto num text-xs text-free">{{ t('shell.user.points', { n: Math.floor(points).toLocaleString(locale) }) }}</span>
          </ShellMenuLink>
        </div>

        <div class="px-4 py-3 border-b border-border space-y-2.5">
          <div class="flex items-center justify-between">
            <span class="text-xs text-text-muted">{{ t('shell.user.theme') }}</span>
            <ThemeSwitcher />
          </div>
          <div class="flex items-center justify-between">
            <span class="text-xs text-text-muted">{{ t('shell.user.language') }}</span>
            <LanguageSwitcher />
          </div>
        </div>

        <!-- Two-factor authentication, next to the other account safety action -->
        <NuxtLink
          to="/security"
          class="flex items-center gap-2 px-4 py-2.5 text-sm text-text-secondary hover:text-text-primary hover:bg-bg-hover"
          role="menuitem"
          @click="open = false"
        >
          <Icon name="ph:shield-check" class="text-text-muted" />{{ t('twofactor.nav') }}
        </NuxtLink>

        <!-- Revokes every other session (lost device, stolen cookie) -->
        <button
          type="button"
          class="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-text-secondary hover:text-text-primary hover:bg-bg-hover"
          role="menuitem"
          :disabled="signingOutOthers"
          @click="signOutOthers"
        >
          <Icon :name="signOutOthersIcon" class="text-text-muted" />{{ signOutOthersLabel }}
        </button>

        <button
          type="button"
          class="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-danger hover:bg-danger/10"
          role="menuitem"
          @click="emit('logout')"
        >
          <Icon name="ph:sign-out" />{{ t('shell.user.signOut') }}
        </button>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { accountEntries, isMenuLink } from '~~/shared/utils/siteLayout';
import { linkItem, type MenuItem } from '~/composables/useSiteMenu';

const emit = defineEmits<{ logout: [] }>();
const { t, locale } = useI18n();
const { user } = useUserSession();

// Links chosen by the admin. Passkey, security and sign out always stay.
const appearance = useAppearance();
const entries = computed<MenuItem[]>(() => accountEntries(appearance.value.layout)
  .filter((entry) => !entry.hidden)
  .map((entry) => {
    if (isMenuLink(entry)) return linkItem(entry);
    if (entry.id === 'integrations') return { id: entry.id, to: '/integrations', text: t('integrations.nav'), icon: 'ph:plugs-connected' };
    if (entry.id === 'profile') return { id: entry.id, to: `/users/${user.value?.id ?? ''}`, text: t('shell.nav.profile'), icon: 'ph:user' };
    return { id: entry.id, to: '/shop', text: t('shell.nav.shop'), icon: 'ph:coins' };
  }));

const root = ref<HTMLElement | null>(null);
const open = ref(false);
const passkey = ref<string | null>(null);
const points = ref<number | null>(null);
const frame = ref<number>();
const color = ref<number>();
const avatarUrl = ref<string | null>(null);
const copied = ref(false);
const signingOutOthers = ref(false);
const signedOutOthers = ref(false);
const signOutOthersFailed = ref(false);
const signOutOthersIcon = computed(() =>
  signedOutOthers.value ? 'ph:check' : signOutOthersFailed.value ? 'ph:warning' : 'ph:devices'
);
const signOutOthersLabel = computed(() =>
  signedOutOthers.value
    ? t('shell.user.signedOutOthers')
    : signOutOthersFailed.value
      ? t('shell.user.signOutOthersFailed')
      : t('shell.user.signOutOthers')
);

// Passkey and balance are not in the client session: load them on demand.
// The balance changes while seeding, so it is refreshed on every opening.
async function loadAccount() {
  const memberId = user.value?.id;
  if (!memberId) return;
  const me = await $fetch<{ enabled: boolean; points: number; avatarUrl: string | null; inventory:{type:string;variant:number;equipped:boolean}[] }>('/api/bonus/me?summary=1').catch(() => null);
  if (me && user.value?.id === memberId) {
    points.value = me.enabled ? me.points : null;
    avatarUrl.value = me.avatarUrl;
    frame.value = me.inventory?.find(i=>i.type==='avatar_frame' && i.equipped)?.variant;
    color.value = me.inventory?.find(i=>i.type==='name_color' && i.equipped)?.variant;
  }
}

function toggle() {
  open.value = !open.value;
  if (!open.value) return;
  // Every opening: the passkey can be reset from the Integrations page
  $fetch<{ passkey: string }>('/api/auth/passkey')
    .then((res) => (passkey.value = res.passkey))
    .catch(() => {});
  loadAccount();
}

async function copyPasskey() {
  if (!passkey.value) return;
  try {
    await navigator.clipboard.writeText(passkey.value);
  } catch {
    // Clipboard unavailable (insecure context) or denied: keep the button as is
    return;
  }
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}

async function signOutOthers() {
  signingOutOthers.value = true;
  signOutOthersFailed.value = false;
  try {
    await $fetch('/api/auth/logout-others', { method: 'POST' });
    signedOutOthers.value = true;
    setTimeout(() => (signedOutOthers.value = false), 2000);
  } catch {
    // Other sessions are still active: say so, so the user can retry
    signOutOthersFailed.value = true;
    setTimeout(() => (signOutOthersFailed.value = false), 4000);
  } finally {
    signingOutOthers.value = false;
  }
}

function onClickOutside(event: MouseEvent) {
  if (root.value && !root.value.contains(event.target as Node)) open.value = false;
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') open.value = false;
}

onMounted(() => {
  window.addEventListener('account-changed', loadAccount);
  loadAccount();
  document.addEventListener('click', onClickOutside);
  document.addEventListener('keydown', onKeydown);
});
onUnmounted(() => {
  window.removeEventListener('account-changed', loadAccount);
  document.removeEventListener('click', onClickOutside);
  document.removeEventListener('keydown', onKeydown);
});

// Another account signed in: drop what belonged to the previous one
watch(() => user.value?.id, (id) => {
  passkey.value = null;
  points.value = null;
  avatarUrl.value = null;
  frame.value = color.value = undefined;
  if (id) loadAccount();
  else open.value = false;
});
</script>
