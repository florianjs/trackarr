<template>
  <div class="modern">
    <div class="modern-dashboard">
      <template v-for="block in blocks" :key="block.id">
        <NuxtErrorBoundary v-if="isPlugin(block.id)">
          <section v-if="block.id==='shoutbox'" :data-edit="mark(block.id)" :class="place(block)" :style="{'--chat-height':CHAT_HEIGHTS[look.shoutbox.height]}">
            <ShoutboxPreview v-if="preview" />
            <Shoutbox v-else embedded />
          </section>
          <LazySitePluginBlock v-else-if="isStoredPlugin(block.id)" :id="block.id" :preview="preview"
            :data-edit="mark(block.id)" :class="place(block)" />
          <LazyMemberQuestCard v-else-if="block.id==='quests'" :data-edit="mark(block.id)" class="member-page"
            :class="place(block)" :options="look.quests" :preview="preview" @rewarded="refresh()" />
          <template #error="{ clearBoundaryError }">
            <p class="card p-4" :class="place(block)" :data-edit="mark(block.id)" role="alert">
              {{ t('plugins.blockFailed') }}
              <button type="button" class="underline" @click="clearBoundaryError()">{{ t('common.refresh') }}</button>
            </p>
          </template>
        </NuxtErrorBoundary>
        <HomeOnline v-else-if="block.id==='online'" :data-edit="mark(block.id)" :class="place(block)"
          :options="look.online" :preview="preview" />
        <HomeFeature :data-edit="mark(block.id)" v-else-if="block.id==='hero'" :class="['edge hero',place(block)]" :featured="data?.posters?.featured" :preview="preview" :home="home" :greeting="greeting" />
        <HomeShowcase :data-edit="mark(block.id)" v-else-if="block.id==='account'" :class="['edge summary',place(block)]" part="account" :home="home" :slides="[]">
          <HomeAccount modern :options="look.account" :account="account" :greeting="greeting" />
        </HomeShowcase>
        <HomeRankings :data-edit="mark(block.id)" v-else-if="block.id==='downloads'||block.id==='comments'" :rankings="data?.posters?.rankings" :preview="preview" :kind="block.id" :panorama="block.panorama" :design="home.design" :options="look[block.id]" :class="place(block)" />
        <HomeCollections :data-edit="mark(block.id)" v-else-if="block.id==='mosaic'||block.id==='discovery'||block.id==='uhd'||isShelf(block.id)"
          :posters="data?.posters?.filtered?.[block.id] ?? data?.posters?.latest" :filtered="Boolean(data?.posters?.filtered?.[block.id])" :preview="preview"
          :class="[{edge:isShelf(block.id)},place(block)]" :kind="block.id" :stored="block.options" />
        <HomeCategories :data-edit="mark(block.id)" v-else-if="block.id==='categories'" :options="look.categories" :class="place(block)" />
        <section :data-edit="mark(block.id)" v-else-if="block.id==='popular'||block.id==='rescue'" class="card" :class="place(block)">
          <div v-if="look[block.id].heading" class="card-header">
            <h2 class="flex items-center gap-2"><Icon :name="block.id==='rescue'?'ph:lifebuoy':'ph:trend-up'" />{{ look[block.id].title || t('admin.layout.'+block.id) }}</h2>
            <NuxtLink v-if="block.id === 'rescue' && !preview" class="text-sm text-free hover:underline" to="/rescue">{{ t('plugins.rescue') }} ↗</NuxtLink>
            <span v-else class="text-xs text-text-secondary">{{ t('dashboard.latest') }}</span>
          </div>
          <div class="grid gap-3 p-4" :class="COLUMNS[look[block.id].columns]">
            <NuxtLink v-for="torrent in lists[block.id]" :key="torrent.infoHash" :to="'/torrents/'+torrent.infoHash"
              class="flex gap-3 items-center p-3 rounded-xl bg-bg-tertiary hover:bg-bg-hover min-w-0">
              <strong v-if="look[block.id].facts.includes('seeders')" class="num text-seed">↑{{ torrent.seeders }}</strong>
              <span class="flex-1 min-w-0">
                <span class="block truncate">{{ torrent.name }}</span>
                <span v-if="notes(torrent,look[block.id].facts)" data-allow-mismatch="text" class="block truncate text-xs text-text-muted">{{ notes(torrent,look[block.id].facts) }}</span>
              </span>
              <span v-if="look[block.id].facts.includes('leechers')" class="num text-leech">↓{{ torrent.leechers }}</span>
            </NuxtLink>
            <p v-if="!lists[block.id].length" class="text-sm text-text-secondary">{{ t('dashboard.noTorrents') }}</p>
          </div>
        </section>
        <section :data-edit="mark(block.id)" v-else-if="block.id==='welcome' && data?.welcomeMessage" class="card p-4 flex gap-3" :class="[place(block),'tone-'+look.welcome.tone,{'justify-center text-center':look.welcome.align==='center'}]">
        <Icon v-if="look.welcome.icons" name="ph:megaphone-simple" class="text-lg text-text-muted shrink-0 mt-0.5" aria-hidden="true" />
        <div class="prose-sm text-sm text-text-secondary [&_a]:underline" v-html="data.welcomeMessage" />
      </section>


        <!-- New torrents -->
        <section :data-edit="mark(block.id)" v-else-if="block.id==='latest'" class="card overflow-hidden" :class="[place(block),{dense:look.latest.density==='compact'}]">
          <div v-if="look.latest.heading || look.latest.link" class="card-header">
            <h2 v-if="look.latest.heading" class="text-sm font-medium">{{ look.latest.title || t('dashboard.latest') }}</h2>
            <NuxtLink v-if="look.latest.link" to="/torrents" class="ms-auto text-xs text-text-muted hover:text-text-primary">{{ t('dashboard.seeAll') }}</NuxtLink>
          </div>
          <table v-if="lists.latest.length" class="data-table">
            <thead>
              <tr>
                <th>{{ t('dashboard.columns.name') }}</th>
                <th v-if="look.latest.facts.includes('size')" class="text-end hidden sm:table-cell">{{ t('dashboard.columns.size') }}</th>
                <th v-if="look.latest.facts.includes('seeders')" class="text-end" :title="t('dashboard.columns.seeders')">
                  <span class="text-seed" aria-hidden="true">↑</span><span class="sr-only">{{ t('dashboard.columns.seeders') }}</span>
                </th>
                <th v-if="look.latest.facts.includes('leechers')" class="text-end" :title="t('dashboard.columns.leechers')">
                  <span class="text-leech" aria-hidden="true">↓</span><span class="sr-only">{{ t('dashboard.columns.leechers') }}</span>
                </th>
                <th v-if="look.latest.facts.includes('age')" class="text-end hidden md:table-cell">{{ t('dashboard.columns.age') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="torrent in lists.latest" :key="torrent.infoHash">
                <td class="max-w-0 w-full">
                  <NuxtLink :to="`/torrents/${torrent.infoHash}`" class="block truncate text-text-primary hover:underline underline-offset-2">
                    {{ torrent.name }}
                  </NuxtLink>
                  <span v-if="torrent.category && look.latest.facts.includes('category')" class="text-xs text-text-muted">{{ torrent.category }}</span>
                </td>
                <td v-if="look.latest.facts.includes('size')" class="num text-end text-text-secondary whitespace-nowrap hidden sm:table-cell">{{ formatSize(torrent.size) }}</td>
                <td v-if="look.latest.facts.includes('seeders')" class="num text-end text-seed">{{ torrent.seeders }}</td>
                <td v-if="look.latest.facts.includes('leechers')" class="num text-end text-leech">{{ torrent.leechers }}</td>
                <td v-if="look.latest.facts.includes('age')" data-allow-mismatch="text" class="num text-end text-text-muted whitespace-nowrap hidden md:table-cell">{{ formatAge(torrent.createdAt) }}</td>
              </tr>
            </tbody>
          </table>
          <div v-else class="card-body text-sm text-text-muted">
            {{ t('dashboard.noTorrents') }}
            <NuxtLink to="/upload" class="text-text-primary underline underline-offset-2">{{ t('dashboard.uploadFirst') }}</NuxtLink>
          </div>
        </section>


          <!-- Open bounties -->
          <section :data-edit="mark(block.id)" v-else-if="block.id==='bounties' && account.points !== null" class="card" :class="[place(block),{dense:look[block.id].density==='compact'}]">
            <div v-if="look.bounties.heading || look.bounties.link" class="card-header">
              <h2 v-if="look.bounties.heading" class="text-sm font-medium">{{ look.bounties.title || t('dashboard.bounties') }}</h2>
              <NuxtLink v-if="look.bounties.link" to="/bounties" class="ms-auto text-xs text-text-muted hover:text-text-primary">{{ t('dashboard.seeAll') }}</NuxtLink>
            </div>
            <ul v-if="data?.bounties.length" class="divide-y divide-border">
              <li v-for="bounty in data.bounties.slice(0,look.bounties.count)" :key="bounty.id">
                <NuxtLink :to="`/bounties/${bounty.id}`" class="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-bg-hover/60">
                  <span class="text-sm truncate">{{ bounty.title }}</span>
                  <span v-if="look.bounties.facts.includes('points')" class="num text-xs text-text-secondary shrink-0">{{ bonusAmount(Math.floor(bounty.totalPoints).toLocaleString(locale)) }}</span>
                </NuxtLink>
              </li>
            </ul>
            <p v-else class="card-body text-sm text-text-muted">
              {{ t('dashboard.noBounties') }}
              <NuxtLink to="/bounties" class="text-text-primary underline underline-offset-2">{{ t('dashboard.requestTorrent') }}</NuxtLink>
            </p>
          </section>

          <!-- Forum -->
          <section :data-edit="mark(block.id)" v-else-if="block.id==='forum'" class="card" :class="[place(block),{dense:look[block.id].density==='compact'}]">
            <div v-if="look.forum.heading || look.forum.link" class="card-header">
              <h2 v-if="look.forum.heading" class="text-sm font-medium">{{ look.forum.title || t('dashboard.forum') }}</h2>
              <NuxtLink v-if="look.forum.link" to="/forum" class="ms-auto text-xs text-text-muted hover:text-text-primary">{{ t('dashboard.seeAll') }}</NuxtLink>
            </div>
            <ul v-if="data?.topics.length" class="divide-y divide-border">
              <li v-for="topic in data.topics.slice(0,look.forum.count)" :key="topic.id">
                <NuxtLink :to="`/forum/topic/${topic.id}`" class="block px-4 py-2.5 hover:bg-bg-hover/60">
                  <span class="block text-sm truncate">{{ topic.title }}</span>
                  <span v-if="look.forum.facts.length" data-allow-mismatch="text" class="block text-xs text-text-muted truncate">
                    {{ look.forum.facts.map(fact => fact==='age' ? formatAge(String(topic.updatedAt)) : topic[fact]).filter(Boolean).join(', ') }}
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
import type { DashboardAccount, HomeBranding, HomePosters } from '~/utils/home';
import { isPlugin, isStoredPlugin } from '~~/shared/utils/sitePlugins';
import { homeSections, type HomeSettings } from '~~/shared/utils/appearance';
import { BLOCK_OPTIONS, blockOptions, isShelf, type BlockOptions } from '~~/shared/utils/homeOptions';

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
  /** Blocks limited to some categories */
  lists?: Partial<Record<'latest' | 'popular' | 'rescue', Dashboard['latest']>>;
  bounties: { id: string; title: string; totalPoints: number }[];
  topics: { id: string; title: string; updatedAt: string; author: string | null; category: string | null }[];
}

const { bonusAmount } = useBonusUnit();
const { t, locale } = useI18n();

const props = defineProps<{ home: HomeSettings; preview?: boolean }>();

/** Lets the visual editor find the block on the page */
const mark = (id: string) => props.preview ? 'block:' + id : undefined;

const { user } = useUserSession();
const dashboardUrl = props.preview ? '/api/dashboard' : '/api/dashboard?home=1';
const { data, refresh } = await useAsyncData(dashboardUrl, usePageLoader<Dashboard>(dashboardUrl));

const { data: branding } = useSharedFetch<HomeBranding>('/api/branding');
const blocks = computed(() => homeSections(props.home).filter(block =>
  block.visible && (block.id !== 'shoutbox' || props.preview || branding.value?.shoutboxEnabled)
  && (block.id !== 'quests' || props.preview || branding.value?.questsEnabled !== false)));

// ---- Options of the blocks
type Block = ReturnType<typeof homeSections>[number];
const look = computed(() => {
  const rows = homeSections(props.home);
  return Object.fromEntries((Object.keys(BLOCK_OPTIONS) as (keyof typeof BLOCK_OPTIONS)[])
    .map(id => [id, blockOptions(id, rows.find(row => row.id === id)?.options)])) as { [B in keyof typeof BLOCK_OPTIONS]: BlockOptions<B> };
});
const place = (block: Block) => {
  const options = look.value[block.id];
  return [{ half: block.half && !isShelf(block.id) }, 'only-' + options.screens, 'space' in options && 'room-' + options.space];
};
const CHAT_HEIGHTS = { small: '22rem', medium: '32rem', large: '46rem' };
const COLUMNS: Record<number, string> = { 2: 'md:grid-cols-2', 3: 'md:grid-cols-2 xl:grid-cols-3' };
const notes = (torrent: Dashboard['latest'][number], facts: readonly string[]) => [
  facts.includes('category') && torrent.category, facts.includes('size') && formatSize(torrent.size),
  facts.includes('age') && formatAge(torrent.createdAt),
].filter(Boolean).join(' · ');
// Blocks limited to some categories have their own list
const LISTS = ['latest', 'popular', 'rescue'] as const;
type Listed = Partial<Record<(typeof LISTS)[number], Dashboard['latest']>>;
const limited = computed(() => LISTS.flatMap(id => look.value[id].categories.length ? [[id, look.value[id].categories] as const] : []));
const drafts = props.preview ? await useAsyncData<Listed>('home:lists', async () => Object.fromEntries(
  await Promise.all(limited.value.map(async ([id, categories]) => [id, await $fetch('/api/admin/appearance/selection',
    { method: 'POST', body: { categories, list: 'torrents' } })])),
), { watch: [() => JSON.stringify(limited.value)] }) : null;
const rowsOf = (id: (typeof LISTS)[number]) => {
  if (!look.value[id].categories.length) return data.value?.latest ?? [];
  return (props.preview ? drafts?.data.value : data.value?.lists)?.[id] ?? [];
};
const lists = computed(() => ({
  latest: rowsOf('latest').slice(0, look.value.latest.count),
  popular: rowsOf('popular').filter(t => t.seeders > 0).sort((a,b) => b.seeders - a.seeders).slice(0, look.value.popular.count),
  rescue: rowsOf('rescue').filter(t => !t.seeders).sort((a,b) => b.leechers - a.leechers).slice(0, look.value.rescue.count),
}));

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
.dense :deep(:is(td,th)),.dense li > a { padding-block:5px }
.tone-accent { border-color:rgb(var(--free)/.55); background:rgb(var(--free)/.1) }
.tone-warning { border-color:rgb(var(--leech)/.55); background:rgb(var(--leech)/.1) }
</style>
