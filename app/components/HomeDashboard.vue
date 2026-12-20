<template>
  <div :class="{ modern }">
    <aside v-if="data?.announcements?.length" class="home-notices" :aria-label="data.announcements[0]?.channelName">
      <Icon name="ph:megaphone-simple-fill" class="text-free text-lg shrink-0" />
      <div class="min-w-0 flex-1">
        <p class="whitespace-pre-wrap [overflow-wrap:anywhere]">{{ data.announcements[0]?.body }}</p>
        <details v-if="data.announcements.length > 1" class="mt-1">
          <summary class="cursor-pointer text-xs text-text-secondary">{{ t('dashboard.seeAll') }} ({{ data.announcements.length }})</summary>
          <p v-for="notice in data.announcements.slice(1)" :key="notice.id" class="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{{ notice.body }}</p>
        </details>
      </div>
      <NuxtLink to="/shoutbox?channel=announcements" class="flex items-center gap-1 text-xs text-free font-medium max-w-[32%]">
        <span class="truncate">{{ data.announcements[0]?.channelName }}</span><Icon name="ph:arrow-up-right" />
      </NuxtLink>
    </aside>
    <div class="space-y-6" :class="{ 'modern-dashboard': modern }">
      <HomeFeature v-if="modern" ref="feature" :preview="preview" :home="home" :greeting="greeting">
        <HomeAccount modern :account="account" :greeting="greeting" @upload="showUpload = true" />
      </HomeFeature>
      <!-- Banner set in Admin → Appearance → Images -->
      <img
        v-if="!modern && appearance.images.homeBanner"
        :src="appearance.images.homeBanner"
        alt=""
        class="w-full h-36 md:h-52 object-cover rounded-lg border border-border"
      />

      <HomeAccount v-if="!modern" :account="account" :modern="false" :greeting="greeting" @upload="showUpload = true" />
      <HomeSiteStats v-if="!modern" />

      <!-- Latest posters (issue #168), hidden while no torrent has one -->
      <PosterSlider v-if="!modern" ref="posterSlider" :compact="home.compactPosters" />

      <HomeRankings ref="rankings" :design="home.design" />

      <!-- Note from the staff (Admin > Branding > Welcome message) -->
      <section v-if="data?.welcomeMessage" class="card p-4 flex gap-3">
        <Icon name="ph:megaphone-simple" class="text-lg text-text-muted shrink-0 mt-0.5" aria-hidden="true" />
        <div class="prose-sm text-sm text-text-secondary [&_a]:underline" v-html="data.welcomeMessage" />
      </section>

      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <!-- New torrents -->
        <section class="card lg:col-span-2 overflow-hidden">
          <div class="card-header">
            <h2 class="text-sm font-medium">{{ t('dashboard.latest') }}</h2>
            <NuxtLink to="/torrents" class="text-xs text-text-muted hover:text-text-primary">{{ t('dashboard.seeAll') }}</NuxtLink>
          </div>
          <table v-if="data?.latest.length" class="data-table">
            <thead>
              <tr>
                <th>{{ t('dashboard.columns.name') }}</th>
                <th class="text-end hidden sm:table-cell">{{ t('dashboard.columns.size') }}</th>
                <th class="text-end" :title="t('dashboard.columns.seeders')">
                  <span class="text-seed" aria-hidden="true">↑</span><span class="sr-only">{{ t('dashboard.columns.seeders') }}</span>
                </th>
                <th class="text-end" :title="t('dashboard.columns.leechers')">
                  <span class="text-leech" aria-hidden="true">↓</span><span class="sr-only">{{ t('dashboard.columns.leechers') }}</span>
                </th>
                <th class="text-end hidden md:table-cell">{{ t('dashboard.columns.age') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="torrent in data.latest" :key="torrent.infoHash">
                <td class="max-w-0 w-full">
                  <NuxtLink :to="`/torrents/${torrent.infoHash}`" class="block truncate text-text-primary hover:underline underline-offset-2">
                    {{ torrent.name }}
                  </NuxtLink>
                  <span v-if="torrent.category" class="text-xs text-text-muted">{{ torrent.category }}</span>
                </td>
                <td class="num text-end text-text-secondary whitespace-nowrap hidden sm:table-cell">{{ formatSize(torrent.size) }}</td>
                <td class="num text-end text-seed">{{ torrent.seeders }}</td>
                <td class="num text-end text-leech">{{ torrent.leechers }}</td>
                <td data-allow-mismatch="text" class="num text-end text-text-muted whitespace-nowrap hidden md:table-cell">{{ formatAge(torrent.createdAt) }}</td>
              </tr>
            </tbody>
          </table>
          <div v-else class="card-body text-sm text-text-muted">
            {{ t('dashboard.noTorrents') }}
            <button type="button" class="text-text-primary underline underline-offset-2" @click="showUpload = true">{{ t('dashboard.uploadFirst') }}</button>
          </div>
        </section>

        <div class="space-y-6">
          <!-- Open bounties -->
          <section v-if="account.points !== null" class="card">
            <div class="card-header">
              <h2 class="text-sm font-medium">{{ t('dashboard.bounties') }}</h2>
              <NuxtLink to="/bounties" class="text-xs text-text-muted hover:text-text-primary">{{ t('dashboard.seeAll') }}</NuxtLink>
            </div>
            <ul v-if="data?.bounties.length" class="divide-y divide-border">
              <li v-for="bounty in data.bounties" :key="bounty.id">
                <NuxtLink :to="`/bounties/${bounty.id}`" class="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-bg-hover/60">
                  <span class="text-sm truncate">{{ bounty.title }}</span>
                  <span class="num text-xs text-text-secondary shrink-0">{{ t('bonus.points', { n: Math.floor(bounty.totalPoints).toLocaleString(locale) }) }}</span>
                </NuxtLink>
              </li>
            </ul>
            <p v-else class="card-body text-sm text-text-muted">
              {{ t('dashboard.noBounties') }}
              <NuxtLink to="/bounties" class="text-text-primary underline underline-offset-2">{{ t('dashboard.requestTorrent') }}</NuxtLink>
            </p>
          </section>

          <!-- Forum -->
          <section class="card">
            <div class="card-header">
              <h2 class="text-sm font-medium">{{ t('dashboard.forum') }}</h2>
              <NuxtLink to="/forum" class="text-xs text-text-muted hover:text-text-primary">{{ t('dashboard.seeAll') }}</NuxtLink>
            </div>
            <ul v-if="data?.topics.length" class="divide-y divide-border">
              <li v-for="topic in data.topics" :key="topic.id">
                <NuxtLink :to="`/forum/topic/${topic.id}`" class="block px-4 py-2.5 hover:bg-bg-hover/60">
                  <span class="block text-sm truncate">{{ topic.title }}</span>
                  <span data-allow-mismatch="text" class="block text-xs text-text-muted truncate">
                    {{ [topic.category, topic.author, formatAge(String(topic.updatedAt))].filter(Boolean).join(', ') }}
                  </span>
                </NuxtLink>
              </li>
            </ul>
            <p v-else class="card-body text-sm text-text-muted">
              {{ t('dashboard.noTopics') }}
              <NuxtLink to="/forum" class="text-text-primary underline underline-offset-2">{{ t('dashboard.startTopic') }}</NuxtLink>
            </p>
          </section>
        </div>
      </div>

      <UploadTorrentModal v-if="!preview" :is-open="showUpload" @close="showUpload = false" @uploaded="refresh(); posterSlider?.refresh(); feature?.refresh(); rankings?.refresh()" />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { DashboardAccount } from '~/utils/home';
import type { HomeSettings } from '~~/shared/utils/appearance';

interface Dashboard {
  account: DashboardAccount;
  welcomeMessage: string | null;
  announcements: { id: string; body: string; channelName: string }[];
  latest: {
    infoHash: string;
    name: string;
    size: number;
    createdAt: string;
    category: string | null;
    seeders: number;
    leechers: number;
  }[];
  bounties: { id: string; title: string; totalPoints: number }[];
  topics: { id: string; title: string; updatedAt: string; author: string | null; category: string | null }[];
}

const { t, locale } = useI18n();
const appearance = useAppearance();
const props = defineProps<{ home: HomeSettings; preview?: boolean }>();
const modern = computed(() => props.home.design !== 'classic');
const rankings = useTemplateRef('rankings');
const feature = useTemplateRef('feature');
const { user } = useUserSession();
const { data, refresh } = await useFetch<Dashboard>('/api/dashboard');

const showUpload = ref(false);
const posterSlider = useTemplateRef<{ refresh: () => Promise<void> }>('posterSlider');

const account = computed(
  () =>
    data.value?.account ?? {
      uploaded: 0, downloaded: 0, memberSince: null, points: null, seeding: 0, leeching: 0, hnr: 0,
    }
);

// Time of day comes from the browser clock, after hydration (the server may
// be in another timezone)
const hour = ref<number | null>(null);
onMounted(() => (hour.value = new Date().getHours()));
const greeting = computed(() => {
  const h = hour.value;
  const key =
    h === null ? 'neutral' : h < 5 || h >= 18 ? 'evening' : h < 12 ? 'morning' : 'afternoon';
  return t(`dashboard.greeting.${key}`, { name: user.value?.username ?? '' });
});
</script>

<style scoped>
.home-notices { display:flex; align-items:flex-start; gap:12px; padding:14px var(--gutter); background:rgb(var(--free)/.09); border-bottom:1px solid rgb(var(--free)/.2); line-height:1.45 }
:not(.modern) > .home-notices { border-radius:var(--radius); margin-bottom:24px; padding-inline:16px }
</style>
