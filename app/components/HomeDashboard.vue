<template>
  <div class="modern">
    <div class="modern-dashboard">
      <template v-for="block in blocks" :key="block.id">
        <HomeFeature v-if="block.id==='hero'" class="edge hero" :featured="data?.posters?.featured" :preview="preview" :home="home" :greeting="greeting" />
        <HomeShowcase v-else-if="block.id==='account'" class="edge summary" part="account" :home="home" :films="[]" :slides="[]">
          <HomeAccount modern :account="account" :greeting="greeting" />
        </HomeShowcase>
        <HomeRankings v-else-if="block.id==='downloads'||block.id==='comments'" :rankings="data?.posters?.rankings" :kind="block.id" :panorama="block.panorama" :design="home.design" />
        <HomeCollections v-else-if="block.id==='mosaic'||block.id==='discovery'||block.id==='uhd'||block.id==='shelf'"
          :posters="data?.posters?.latest" :class="{edge:block.id==='shelf'}" :kind="block.id" :home="home" />
        <HomeCategories v-else-if="block.id==='categories'" />
        <section v-else-if="block.id==='popular'||block.id==='rescue'" class="card">
          <div class="card-header">
            <h2 class="flex items-center gap-2"><Icon :name="block.id==='rescue'?'ph:lifebuoy':'ph:trend-up'" />{{ t('admin.layout.'+block.id) }}</h2>
            <span class="text-xs text-text-secondary">{{ t('dashboard.latest') }}</span>
          </div>
          <div class="grid md:grid-cols-2 gap-3 p-4">
            <NuxtLink v-for="torrent in lists[block.id]" :key="torrent.infoHash" :to="'/torrents/'+torrent.infoHash"
              class="flex gap-3 items-center p-3 rounded-xl bg-bg-tertiary hover:bg-bg-hover min-w-0">
              <strong class="num text-seed">↑{{ torrent.seeders }}</strong>
              <span class="truncate flex-1">{{ torrent.name }}</span><span class="num text-leech">↓{{ torrent.leechers }}</span>
            </NuxtLink>
            <p v-if="!lists[block.id].length" class="text-sm text-text-secondary">{{ t('dashboard.noTorrents') }}</p>
          </div>
        </section>
        <section v-else-if="block.id==='welcome' && data?.welcomeMessage" class="card p-4 flex gap-3">
        <Icon name="ph:megaphone-simple" class="text-lg text-text-muted shrink-0 mt-0.5" aria-hidden="true" />
        <div class="prose-sm text-sm text-text-secondary [&_a]:underline" v-html="data.welcomeMessage" />
      </section>


        <!-- New torrents -->
        <section v-else-if="block.id==='latest'" class="card overflow-hidden">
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
            <NuxtLink to="/upload" class="text-text-primary underline underline-offset-2">{{ t('dashboard.uploadFirst') }}</NuxtLink>
          </div>
        </section>


          <!-- Open bounties -->
          <section v-else-if="block.id==='bounties' && account.points !== null" class="card">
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
          <section v-else-if="block.id==='forum'" class="card">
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
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { DashboardAccount, HomePosters } from '~/utils/home';
import { homeSections, type HomeSettings } from '~~/shared/utils/appearance';

interface Dashboard {
  posters?: HomePosters;
  account: DashboardAccount;
  welcomeMessage: string | null;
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

const props = defineProps<{ home: HomeSettings; preview?: boolean }>();

const { user } = useUserSession();
const dashboardUrl = props.preview ? '/api/dashboard' : '/api/dashboard?home=1';
const { data } = await useAsyncData(dashboardUrl, usePageLoader<Dashboard>(dashboardUrl));

const blocks = computed(() => homeSections(props.home).filter(block => block.visible));
const lists = computed(() => {
  const latest = data.value?.latest ?? [];
  return {
    popular: latest.filter(t => t.seeders > 0).sort((a,b) => b.seeders - a.seeders).slice(0,6),
    rescue: latest.filter(t => !t.seeders).sort((a,b) => b.leechers - a.leechers).slice(0,6),
  };
});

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
