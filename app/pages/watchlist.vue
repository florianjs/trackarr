<template>
  <div class="space-y-6">
    <MemberHeading icon="ph:bookmark-simple-duotone" :title="t('watchlist.title')" :subtitle="t('watchlist.intro')">
      <button type="button" class="btn btn-secondary" :title="t('watchlist.feedHint')" @click="copyFeed">
        <Icon name="ph:rss" aria-hidden="true" />{{ t('watchlist.feed') }}
      </button>
    </MemberHeading>

    <div class="flex flex-wrap items-center gap-2">
      <button v-for="tab in tabs" :key="tab.type" type="button" class="btn" :class="type === tab.type ? 'btn-primary' : 'btn-secondary'"
        :aria-pressed="type === tab.type" @click="setFilters({ tab: tab.type === 'uploader' ? 'uploaders' : undefined, sort: undefined, onlyNew: undefined })">
        <Icon :name="tab.icon" aria-hidden="true" />{{ t(tab.label) }} <span class="num opacity-75">{{ tab.total }}</span>
      </button>
      <span class="flex-1" />
      <button type="button" class="btn btn-secondary aria-pressed:!border-current" :aria-pressed="onlyNew"
        @click="setFilters({ onlyNew: onlyNew ? undefined : '1' })">
        <Icon name="ph:sparkle" aria-hidden="true" />{{ t('watchlist.onlyNew') }} <span class="num opacity-75">{{ fresh }}</span>
      </button>
      <template v-if="type === 'torrent'">
        <button type="button" class="btn btn-secondary aria-pressed:!border-current" :aria-pressed="seeded"
          @click="setFilters({ seeded: seeded ? undefined : '1' })">
          <Icon name="ph:arrow-up-bold" aria-hidden="true" />{{ t('watchlist.seeded') }}
        </button>
        <select class="input w-auto" :value="categoryId" :aria-label="t('common.category')"
          @change="setFilters({ categoryId: ($event.target as HTMLSelectElement).value || undefined })">
          <option value="">{{ t('watchlist.allCategories') }}</option>
          <option v-for="category in flatCategories" :key="category.id" :value="category.id">{{ category.path }}</option>
        </select>
      </template>
    </div>

    <div class="results" :aria-busy="pending" :class="{ 'opacity-60': pending }">
      <div v-if="error" class="card p-8 text-center" role="alert">
        <button type="button" class="btn btn-secondary" @click="refresh()">{{ t('torrents.list.retry') }}</button>
      </div>
      <div v-else-if="!data?.pagination.total" class="card p-10 text-center">
        <p class="text-sm text-text-primary">{{ t(filtered ? 'watchlist.noMatch' : `watchlist.empty.${type}`) }}</p>
        <button v-if="filtered" type="button" class="btn btn-secondary mt-4"
          @click="setFilters({ onlyNew: undefined, seeded: undefined, categoryId: undefined })">{{ t('torrents.list.resetFilters') }}</button>
        <NuxtLink v-else to="/torrents" class="btn btn-primary mt-4">{{ t('torrents.list.title') }}</NuxtLink>
      </div>
      <div v-else-if="type === 'torrent'" class="card overflow-hidden">
        <TorrentTable v-model:sort="sort" :torrents="data.torrents" :categories="flatCategories" @unwatched="refresh()" />
      </div>
      <ul v-else class="space-y-4">
        <li v-for="uploader in data.uploaders" :key="uploader.id" class="card" :data-uploader="uploader.username">
          <div class="card-header flex flex-wrap items-center gap-3">
            <NuxtLink :to="'/users/' + uploader.userId" class="flex items-center gap-2 min-w-0 font-semibold text-text-primary">
              <UserAvatar :name="uploader.username" :url="uploader.avatarUrl" size="sm" /><bdi class="truncate">{{ uploader.username }}</bdi>
            </NuxtLink>
            <span v-if="uploader.newUploads" class="fresh">{{ t('watchlist.newUploads', { count: uploader.newUploads }, uploader.newUploads) }}</span>
            <WatchToggle class="btn btn-ghost !px-2 ms-auto" type="uploader" :target="uploader.userId" :name="uploader.username" @changed="refresh()" />
          </div>
          <p v-if="uploader.hidden" class="p-4 text-sm text-text-muted"><Icon name="ph:lock" aria-hidden="true" /> {{ t('watchlist.unavailable') }}</p>
          <p v-else-if="!uploader.latest.length" class="p-4 text-sm text-text-muted">{{ t('users.profile.noUploads') }}</p>
          <ul v-else>
            <li v-for="upload in uploader.latest" :key="upload.infoHash" class="flex items-center gap-3 px-4 py-2.5 text-sm border-t border-border first:border-t-0">
              <NuxtLink :to="'/torrents/' + upload.infoHash" class="flex-1 min-w-0 break-words text-text-primary hover:underline underline-offset-2"><bdi>{{ upload.name }}</bdi></NuxtLink>
              <span v-if="upload.isNew" class="fresh">{{ t('watchlist.new') }}</span>
              <span class="num text-text-muted whitespace-nowrap">{{ formatSize(upload.size) }}</span>
              <time class="text-text-muted whitespace-nowrap" :datetime="upload.createdAt" :title="formatDate(upload.createdAt)" data-allow-mismatch="text">{{ formatAge(upload.createdAt) }}</time>
            </li>
          </ul>
        </li>
      </ul>
    </div>
    <ListPagination v-model:page="page" :pages="data?.pagination.pages ?? 0" />
  </div>
</template>

<script setup lang="ts">
import { flattenCategories } from '~~/shared/utils/categoryTree';
import type { TorrentRow } from '~/components/TorrentTable.vue';
import type { WatchType } from '~~/shared/utils/watchlist';
import { useNotificationStore } from '~/stores/notifications';

interface Category {
  id: string;
  name: string;
  subcategories?: Category[];
}
interface Watchlist {
  type: WatchType;
  at: string;
  counts: { torrents: number; newTorrents: number; uploaders: number; newUploads: number };
  pagination: { page: number; limit: number; total: number; pages: number };
  torrents: TorrentRow[];
  uploaders: {
    id: string; userId: string; username: string; avatarUrl: string | null; hidden: boolean; newUploads: number;
    latest: { infoHash: string; name: string; size: number; createdAt: string; isNew: boolean }[];
  }[];
}

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const notices = useNotificationStore();
useHead({ title: () => t('watchlist.title') });

const { page, clampPage } = useListPage();
const param = (key: string) => typeof route.query[key] === 'string' ? route.query[key] as string : '';
function setFilters(changes: Record<string, string | undefined>) {
  void router.replace({ query: { ...route.query, ...changes, page: undefined } });
}
const type = computed<WatchType>(() => param('tab') === 'uploaders' ? 'uploader' : 'torrent');
const onlyNew = computed(() => param('onlyNew') === '1');
const seeded = computed(() => type.value === 'torrent' && param('seeded') === '1');
const categoryId = computed(() => type.value === 'torrent' ? param('categoryId') : '');
const filtered = computed(() => onlyNew.value || seeded.value || Boolean(categoryId.value));
const sort = computed({
  get: () => param('sort') || 'saved:desc',
  set: (value: string) => setFilters({ sort: value }),
});

const { data: categories } = await useSharedFetch<Category[]>('/api/categories');
const flatCategories = computed(() => flattenCategories(categories.value ?? []));

const { data, error, pending, refresh } = await useFetch<Watchlist>('/api/watchlist', {
  query: computed(() => ({
    type: type.value, page: page.value, sort: type.value === 'torrent' ? sort.value : undefined,
    onlyNew: onlyNew.value ? '1' : undefined, seeded: seeded.value ? '1' : undefined,
    categoryId: categoryId.value || undefined,
  })),
});
if (error.value?.statusCode === 404) throw createError({ statusCode: 404 });
clampPage(() => data.value?.pagination.pages);

const tabs = computed(() => [
  { type: 'torrent' as const, icon: 'ph:files', label: 'watchlist.torrents', total: data.value?.counts.torrents ?? 0 },
  { type: 'uploader' as const, icon: 'ph:users-three', label: 'watchlist.uploaders', total: data.value?.counts.uploaders ?? 0 },
]);
const fresh = computed(() => (type.value === 'torrent' ? data.value?.counts.newTorrents : data.value?.counts.newUploads) ?? 0);

// "New" lasts for the whole visit: filters and pages ask the server again, so
// the visit is only recorded on the way out, with the date it began.
const opened = new Set<WatchType>();
let startedAt: string | undefined;
// The previous tab stays in `data` while the next one loads: only what the
// server answered was seen.
watch(data, () => {
  if (!import.meta.client || !data.value) return;
  startedAt ??= data.value.at;
  opened.add(data.value.type);
}, { immediate: true });
function leave() {
  if (!startedAt || !opened.size) return;
  const body = { types: [...opened], at: startedAt };
  opened.clear();
  void $fetch('/api/watchlist/seen', { method: 'POST', body, keepalive: true }).catch(() => {});
}
onMounted(() => window.addEventListener('pagehide', leave));
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', leave);
  leave();
});

async function copyFeed() {
  try {
    const { passkey } = await $fetch<{ passkey: string }>('/api/auth/passkey');
    const url = new URL('/api/rss/watchlist', window.location.origin);
    url.searchParams.set('passkey', passkey);
    await navigator.clipboard.writeText(url.href);
    notices.success(t('watchlist.feedCopied'), t('watchlist.feedHint'));
  } catch {
    notices.error(t('watchlist.feedFailed'));
  }
}
</script>

<style scoped>
.results { --tone:var(--site-tone,rgb(var(--ink))); container:catalogue / inline-size }
.fresh { padding:1px 7px; border-radius:5px; font-size:11px; font-weight:600; white-space:nowrap; color:var(--tone); background:color-mix(in srgb,var(--tone) 12%,transparent) }
</style>
