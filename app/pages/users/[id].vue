<template>
  <div class="w-full">

    <div v-if="pending" class="flex justify-center py-12">
      <Icon
        name="ph:spinner-bold"
        class="w-8 h-8 animate-spin text-text-muted"
      />
    </div>

    <div v-else-if="error" class="card">
      <div class="card-body text-center py-12">
        <Icon
          name="ph:user-bold"
          class="w-12 h-12 text-text-muted mx-auto mb-4"
        />
        <p class="text-text-muted">{{ t('users.profile.notFound') }}</p>
      </div>
    </div>

    <MemberHeading v-else-if="user?.hidden" icon="ph:lock-duotone" :title="user.username" :subtitle="t('rewards.private')" />
    <template v-else-if="user">
      <template v-if="editing && me?.id === user.id">
        <ProfileEditor :profile="user" @cancel="closeEditor" @saved="closeEditor(); refreshProfile()" />
        <PeerChoices :admin="!!me.isAdmin && !me.twoFactorSetup" />
      </template>
      <section v-else class="card identity mb-6 overflow-hidden" :class="{ paused, bannered: user.outfit?.profile_banner }">
        <ProfileBanner v-if="user.outfit?.profile_banner" class="h-36" :value="user.outfit.profile_banner" />
        <div class="card-body profile-hero flex flex-wrap items-center gap-6">
          <ProfileScene v-if="scene" :key="scene" :scene="scene" class="hero-scene" />
          <button v-if="scene || hasMotion" class="motion-control"
            :title="t(paused?'bonus.shop.playScene':'bonus.shop.pauseScene')"
            :aria-label="t(paused?'bonus.shop.playScene':'bonus.shop.pauseScene')" @click="paused=!paused">
            <Icon :name="paused?'ph:play-fill':'ph:pause-fill'" />
          </button>
          <MemberPortrait class="hero-portrait" :ring="user.outfit?.avatar_frame" :name="user.username" :url="user.avatarUrl" :icon="user.frame?.icon" :image="user.frame?.image" large />
          <div class="flex-1 min-w-[min(100%,210px)]">
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="text-3xl font-semibold tracking-tight break-all"><MemberName :value="user.outfit?.name_color">{{ user.username }}</MemberName></h1>
              <span v-if="user.isAdmin || user.isModerator" class="member-chip">{{ t(user.isAdmin ? 'common.admin' : 'users.profile.modBadge') }}</span>
              <span v-if="user.title" class="member-chip"><Icon name="ph:medal" />{{ trophyName(user.title) }}</span>
            </div>
            <p v-if="user.bio" class="py-2 whitespace-pre-wrap break-words">{{ user.bio }}</p>
            <div class="mt-2 text-sm text-text-secondary flex flex-wrap gap-x-5 gap-y-2">
              <span v-if="user.createdAt">{{ t('users.profile.memberSince') }} · {{ formatDate(user.createdAt) }}</span>
              <span v-if="user.lastSeen">{{ t('users.profile.lastSeen') }} · {{ formatAge(user.lastSeen) }}</span>
              <span class="inline-flex items-center gap-1"><Icon :name="user.privateProfile ? 'ph:lock' : 'ph:globe'" />{{ t(user.privateProfile ? 'rewards.private' : 'rewards.public') }}</span>
            </div>
          </div>
          <button v-if="me?.id === user.id" class="btn btn-primary" @click="editing = true"><Icon name="ph:pencil-simple" />{{ t('rewards.edit') }}</button>
          <div v-else class="flex flex-wrap gap-2">
            <WatchToggle v-if="!user.privateProfile && !uploadsForbidden" class="btn btn-secondary" type="uploader" :target="user.id" labelled />
            <NuxtLink :to="{ path: '/messages', query: { to: user.username } }" class="btn btn-secondary">
              <Icon name="ph:chat-circle-text" />{{ t('messages.sendMessage') }}
            </NuxtLink>
          </div>
        </div>
        <ProfileCollection v-if="me?.id === user.id" :inventory="user.inventory ?? []"
          :name="user.username" :url="user.avatarUrl" :outfit="user.outfit ?? {}" :visibility="user.profileCosmetics"
          :profile-scene="user.profileScene ?? 'auto'" @scene="updateScene" @changed="updateOutfit" />
        <div v-if="user.trophiesEnabled && ((user.collected?.length ?? 0) || me?.id === user.id)" class="card-header border-t border-border flex gap-3">
          <NuxtLink to="/trophies" class="flex items-center gap-2"><Icon name="ph:trophy-duotone" />{{ t('rewards.title') }} · {{ user.collected?.length ?? 0 }} ↗</NuxtLink>
          <div class="flex flex-wrap gap-2">
            <img v-for="item in user.collected ?? []" :key="item.id" :src="trophyArt(item.icon, item.image)" class="rounded-full w-12" :alt="trophyName(item)" :title="trophyName(item)" />
          </div>
        </div>
      </section>

      <FreeleechTokenWallet v-if="me?.id === user.id" />

      <UserModerationPanel
        v-if="canModerate"
        :key="user.id"
        :user-id="user.id"
        :username="user.username"
        @changed="refreshProfile"
      />

      <!-- Stats Grid -->
      <div v-if="user.ratio !== undefined" class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div class="card">
          <div class="card-body text-center">
            <span
              class="text-xs font-bold text-text-muted block mb-1"
              >{{ t('common.ratio') }}</span
            >
            <span class="text-2xl font-bold" :class="ratioClass">{{
              ratioFormatted
            }}</span>
          </div>
        </div>
        <div class="card">
          <div class="card-body text-center">
            <span
              class="text-xs font-bold text-text-muted block mb-1"
              >{{ t('common.uploaded') }}</span
            >
            <span class="text-2xl font-bold text-green-400">{{
              formatSize(user.uploaded ?? 0)
            }}</span>
          </div>
        </div>
        <div class="card">
          <div class="card-body text-center">
            <span
              class="text-xs font-bold text-text-muted block mb-1"
              >{{ t('common.downloaded') }}</span
            >
            <span class="text-2xl font-bold text-yellow-400">{{
              formatSize(user.downloaded ?? 0)
            }}</span>
          </div>
        </div>
        <div class="card">
          <div class="card-body text-center">
            <span
              class="text-xs font-bold text-text-muted block mb-1"
              >{{ t('users.profile.uploads') }}</span
            >
            <span class="text-2xl font-bold text-text-primary">{{
              user.uploadsCount ?? 0
            }}</span>
          </div>
        </div>
      </div>

      <!-- User's Torrents -->
      <div v-if="!uploadsForbidden" class="card" id="user-uploads">
        <div class="card-header flex items-center justify-between">
          <h2 class="font-bold text-text-primary">{{ t('users.profile.uploadedTorrents') }}</h2>
        </div>
        <div class="card-body !p-0 overflow-x-auto">
          <div v-if="uploadsPending" class="flex justify-center py-8">
            <Icon
              name="ph:spinner-bold"
              class="w-6 h-6 animate-spin text-text-muted"
            />
          </div>
          <div
            v-else-if="!uploads?.data?.length"
            class="text-center py-8 text-text-muted text-sm"
          >
            {{ t('users.profile.noUploads') }}
          </div>
          <table v-else class="w-full">
            <thead>
              <tr
                class="text-start text-xs font-bold text-text-muted border-b border-border"
              >
                <th class="px-4 py-3">{{ t('common.name') }}</th>
                <th class="px-4 py-3 text-end">{{ t('common.size') }}</th>
                <th class="px-4 py-3 text-center">{{ t('users.profile.seedersLeechers') }}</th>
                <th class="hidden sm:table-cell px-4 py-3 text-end">{{ t('users.profile.uploadedAt') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="torrent in uploads.data"
                :key="torrent.id"
                class="border-b border-border/50 hover:bg-bg-secondary/50 transition-colors"
              >
                <td class="px-4 py-3">
                  <NuxtLink
                    :to="`/torrents/${torrent.infoHash}`"
                    class="text-sm font-medium text-text-primary hover:text-white transition-colors line-clamp-2 sm:line-clamp-1 [overflow-wrap:anywhere]"
                  >
                    {{ torrent.name }}
                  </NuxtLink>
                  <div class="text-xs text-text-muted">
                    {{ torrent.category?.name || t('users.profile.uncategorized') }}<span class="sm:hidden"> · {{ formatAge(torrent.createdAt) }}</span>
                  </div>
                </td>
                <td class="px-2 sm:px-4 py-3 text-end text-sm text-text-secondary whitespace-nowrap">
                  {{ formatSize(torrent.size) }}
                </td>
                <td class="px-2 sm:px-4 py-3 text-center whitespace-nowrap">
                  <span class="text-green-400 text-sm">{{
                    torrent.stats.seeders
                  }}</span>
                  <span class="text-text-muted mx-1">/</span>
                  <span class="text-yellow-400 text-sm">{{
                    torrent.stats.leechers
                  }}</span>
                </td>
                <td class="hidden sm:table-cell px-4 py-3 text-end text-sm text-text-muted">
                  {{ formatAge(torrent.createdAt) }}
                </td>
              </tr>
            </tbody>
          </table>

          <ListPagination v-model:page="uploadsPage" :pages="uploads?.pagination.pages ?? 0" anchor="user-uploads" />
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { resolveScene, type SceneChoice } from '~~/shared/utils/profileScenes';
import { animatedCosmetic, type CosmeticType, type Outfit } from '~~/shared/utils/cosmetics';
import type { CosmeticVisibility } from '~~/shared/utils/cosmeticVisibility';
import { formatSize, formatDate, formatAge } from '~/utils/format';
import { moderationRights } from '~~/shared/utils/userModeration';
import type { ProfilePrivacy } from '~~/shared/utils/profilePrivacy';

import { trophyArt } from '~~/shared/utils/trophies';
definePageMeta({ key: route => route.path });
type Reward = { id: string; name: string; icon: number; image: string | null };
interface UserProfile {
  hidden?: boolean;
  privateProfile: boolean;
  bio?: string;
  profilePrivacy?: ProfilePrivacy;
  outfit?: Outfit;
  profileScene?: SceneChoice;
  inventory?: {type:CosmeticType;variant:number}[];
  profileCosmetics?: CosmeticVisibility;
  trophiesEnabled?: boolean;
  collected?: Reward[];
  title?: Reward | null;
  frame?: Reward | null;
  id: string;
  username: string;
  isAdmin: boolean;
  isModerator: boolean;
  uploaded?: number;
  downloaded?: number;
  createdAt?: string;
  lastSeen?: string;
  avatarUrl: string | null;
  ratio?: number | null;
  uploadsCount?: number;
}

interface TorrentItem {
  id: string;
  infoHash: string;
  name: string;
  size: number;
  createdAt: string;
  category?: { name: string } | null;
  stats: { seeders: number; leechers: number; completed: number };
}

interface UploadsResponse {
  data: TorrentItem[];
  pagination: { page: number; limit: number; total: number; pages: number };
}

const { t } = useI18n();
const trophyName = useTrophyName();
const { user: me } = useUserSession();
const route = useRoute();
const userId = route.params.id as string;
const editing = ref(route.query.edit === '1');
function closeEditor() {
  editing.value = false;
  if (route.query.edit) navigateTo({ path: route.path, query: { ...route.query, edit: undefined } }, { replace: true });
}

// Fetch user profile
const {
  data: user,
  pending,
  error,
  refresh: refreshProfile,
} = await useFetch<UserProfile>(() => `/api/users/${userId}`, { key:'member-profile:'+userId+':'+me.value?.id });

const paused = ref(false);
const scene = computed(() => resolveScene(user.value?.profileScene ?? 'auto', user.value?.outfit ?? {}));
const hasMotion = computed(() => Object.entries(user.value?.outfit ?? {}).some(([type, value]) => animatedCosmetic(type, value)));
function updateScene(profileScene:SceneChoice) {
  if (user.value) user.value = { ...user.value, profileScene };
}

function updateOutfit(outfit:Outfit) {
  // useFetch returns a shallow ref. Replace the root so all previews update.
  if (user.value) user.value = { ...user.value, outfit };
}

// Staff tools, never on your own profile (rules re-checked server-side)
const canModerate = computed(
  () => !!user.value && moderationRights(me.value, user.value).view
);

// Fetch user uploads with pagination
const { page: uploadsPage, clampPage } = useListPage();
const { data: uploads, pending: uploadsPending, error: uploadsError } =
  await useFetch<UploadsResponse>(() => `/api/users/${userId}/uploads`, {
    immediate: !!user.value && !user.value.hidden,
    query: { page: uploadsPage, limit: 10 },
  });
const uploadsForbidden = computed(() => uploadsError.value?.statusCode === 403);
clampPage(() => uploads.value?.pagination.pages);

// Ratio formatting
const ratioFormatted = computed(() => {
  if (!user.value) return '0.00';
  if (user.value.ratio === undefined) return '';
  if (user.value.ratio === null) return '∞';
  return user.value.ratio.toFixed(2);
});

const ratioClass = computed(() => {
  if (!user.value) return 'text-text-primary';
  const r = user.value.ratio;
  if (r === undefined) return 'text-text-primary';
  if (r === null || r >= 2) return 'text-green-400';
  if (r >= 1) return 'text-white';
  if (r >= 0.5) return 'text-yellow-400';
  return 'text-red-400';
});

// Page meta
useHead({
  title: () =>
    user.value?.username
      ? t('users.profile.pageTitle', { username: user.value.username })
      : t('users.profile.pageTitleFallback'),
});
</script>

<style scoped>
.identity { background:linear-gradient(112deg,var(--wash),transparent 80%),rgb(var(--surface)); isolation:isolate; position:relative }
.identity::before { content:""; position:absolute; inset:0; pointer-events:none; z-index:-1; background:radial-gradient(var(--tone) .9px,transparent 1px) center/14px 14px; opacity:.2; mask-image:linear-gradient(120deg,transparent 45%,black 78%,transparent) }
.profile-hero { position:relative; isolation:isolate; min-height:200px }
.bannered .profile-hero { min-height:0; align-items:flex-start; padding-top:18px }
.identity.bannered .hero-portrait { margin-top:-66px }
.bannered .motion-control { top:-44px }
.hero-scene { z-index:-1; mask-image:linear-gradient(to right,transparent 12%,#0002 43%,#000 72%) }
.motion-control { position:absolute; inset-inline-end:12px; top:10px; display:grid; place-items:center; width:32px; height:32px; border-radius:50%; color:white; background:#0b0d1dbb; border:1px solid #ffffff40 }
.motion-control:hover { background:#0b0d1d }
.identity.paused :deep(*),.identity.paused :deep(*::after),.identity.paused :deep(*::before) { animation-play-state:paused!important }
@media(prefers-reduced-motion:reduce) { .motion-control { display:none } }
@media(max-width:850px) {
  .hero-scene { mask-image:linear-gradient(to left,#000 5%,transparent 65%),linear-gradient(to bottom,#000 14%,transparent 75%); mask-composite:intersect }
  .profile-hero { padding-block:28px; gap:16px }
}
@media(max-width:600px) { .profile-hero { flex-direction:column; align-items:flex-start } }
</style>
