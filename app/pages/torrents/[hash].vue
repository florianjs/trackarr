<template>
  <div v-if="torrent" class="space-y-6">
    <NuxtLink :to="backToList" class="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text-primary">
      <Icon name="ph:arrow-left" class="rtl:-scale-x-100" aria-hidden="true" />{{ t('torrents.detail.backToIndex') }}
    </NuxtLink>

    <!-- The screen takes the place of the banner, once its code has arrived -->
    <LazyMediaPlayer v-if="playerOpen && torrent.playerEnabled" :key="torrent.infoHash" :hash="torrent.infoHash" @vue:mounted="playerReady = true"
      :poster="torrent.poster ? `/uploads/${torrent.poster}` : undefined"
      :banner="torrent.banner ? `/uploads/${torrent.banner}` : undefined" />
    <div v-if="torrent.banner && !(playerOpen && playerReady)" class="panorama">
      <img :src="`/uploads/${torrent.banner}`" alt=""
      class="w-full h-full object-cover" />
    </div>

    <!-- Header -->
    <header class="release-heading flex flex-wrap items-center justify-between gap-5">
      <div class="flex flex-1 items-center gap-5 min-w-[min(100%,340px)]">
      <img
        v-if="torrent.poster"
        :src="`/uploads/${torrent.poster}`"
        :alt="t('poster.alt', { name: torrent.name })"
        class="w-24 sm:w-32 aspect-[2/3] shrink-0 self-start rounded-md object-cover border border-border bg-bg-tertiary"
        loading="lazy"
      />
      <div class="min-w-0">
        <h1 class="text-xl sm:text-3xl font-semibold tracking-tight break-words">{{ torrent.name }}</h1>
        <p class="mt-1.5 text-sm text-text-muted">
          <span v-if="torrent.category">{{ torrent.category.name }}</span>
          <span v-if="torrent.category"> · </span>
          <span class="num">{{ formatSize(torrent.size) }}</span>
          <span> · </span>
          <span :title="formatDate(torrent.createdAt)">{{ formatAge(torrent.createdAt) }}</span>
          <template v-if="torrent.uploader">
            <span> · </span>
            <i18n-t keypath="torrents.detail.uploadedBy" tag="span" scope="global">
              <template #user>
                <NuxtLink :to="`/users/${torrent.uploader.id}`" class="text-text-secondary hover:underline underline-offset-2">{{ torrent.uploader.username }}</NuxtLink>
              </template>
            </i18n-t>
          </template>
        </p>
        <TorrentSupport
          v-if="torrent.isApproved && torrent.isActive && torrent.uploader"
          :key="torrent.infoHash + torrent.uploader.id"
          :hash="torrent.infoHash" :uploader="torrent.uploader" :thanks="torrent.thanks"
          @thanked="torrent = { ...torrent, thanks: $event }" @reload="refresh()"
        />
        <p v-if="torrent.federated" class="mt-2 text-sm text-text-secondary">
          <Icon name="ph:share-network" aria-hidden="true" /> {{ t('federation.imported') }}
        </p>
        <div v-if="torrent.tags.length || externalLinks.length" class="mt-3 flex flex-wrap items-center gap-1.5">
          <span v-for="tag in torrent.tags" :key="tag.id" class="text-xs px-2 py-0.5 rounded-full bg-bg-tertiary border border-border text-text-secondary">
            {{ tag.name }}
          </span>
          <a
            v-for="link in externalLinks"
            :key="link.label"
            :href="link.href"
            target="_blank"
            rel="noopener noreferrer"
            class="text-xs px-2 py-0.5 rounded-full border border-border text-text-secondary hover:text-text-primary hover:border-border-hover inline-flex items-center gap-1"
          >{{ link.label }}<Icon name="ph:arrow-square-out" aria-hidden="true" /></a>
        </div>
      </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <TorrentDownload :hash="torrent.infoHash" :can-download="torrent.canDownload" class="btn btn-primary" @click="downloadHint?.dismiss()">
          <Icon name="ph:download-simple" aria-hidden="true" />{{ t('torrents.detail.download') }}
        </TorrentDownload>
        <FreeleechTokenUse v-if="torrent.isActive" :hash="torrent.infoHash" v-bind="torrent.freeleechToken" @spent="refresh()" />
        <button v-if="torrent.playerEnabled" class="btn btn-secondary" :aria-expanded="playerOpen" @click="playerOpen = !playerOpen">
          <Icon :name="playerOpen ? 'ph:x' : 'ph:play-fill'" />{{ t(playerOpen ? 'common.close' : 'media.title') }}
        </button>
        <WatchToggle class="btn btn-secondary" type="torrent" :target="torrent.infoHash" labelled />
        <NuxtLink v-if="torrent.isApproved" :to="{path:'/upload',query:{version:torrent.infoHash}}" class="btn btn-secondary">
          <Icon name="ph:stack-plus" />{{ t('torrents.detail.addVersion') }}
        </NuxtLink>
        <button v-if="canEdit" type="button" class="btn btn-secondary" @click="showEditModal = true">
          <Icon name="ph:pencil-simple" aria-hidden="true" />{{ t('common.edit') }}
        </button>
        <button v-if="canTransfer" type="button" class="btn btn-secondary" @click="showTransfer = true">
          <Icon name="ph:user-switch" aria-hidden="true" />{{ t('torrents.transfer.action') }}
        </button>
        <button type="button" class="btn btn-ghost !px-2" :title="t('torrents.detail.report')" :aria-label="t('torrents.detail.report')" @click="showReport = true">
          <Icon name="ph:flag" class="block" />
        </button>
        <button
          v-if="canEdit"
          type="button"
          class="btn btn-ghost !px-2 hover:!text-danger"
          :title="t('common.delete')"
          :aria-label="t('common.delete')"
          @click="confirmDelete"
        >
          <Icon name="ph:trash" class="block" />
        </button>
      </div>
      <FeatureHint
        v-if="torrent.federated && torrent.isApproved && torrent.isActive"
        ref="downloadHint" feature="importedDownload" class="basis-full"
      >
        <strong class="font-semibold text-text-primary">{{ t('torrents.detail.download') }}</strong>
      </FeatureHint>
    </header>

    <ReleaseVersions v-if="torrent.versions?.length" :key="torrent.infoHash" :versions="torrent.versions"
      :current="{infoHash:torrent.infoHash,name:torrent.name,size:torrent.size,createdAt:torrent.createdAt,
        uploader:torrent.uploader?.username ?? null,seeders:torrent.stats.seeders,leechers:torrent.stats.leechers,suggested:false,
        canDownload:torrent.canDownload}" />

    <!-- Pending review: staff decide here, without going through the queue -->
    <section v-if="!torrent.isApproved" class="card border-leech/40 p-4 flex flex-wrap items-center gap-3" role="status">
      <Icon name="ph:hourglass-medium" class="text-leech" aria-hidden="true" />
      <p class="text-sm text-text-secondary flex-1 min-w-48">{{ t('torrents.detail.pendingReview') }}</p>
      <template v-if="isStaff">
        <input
          v-model="rejectReason"
          type="text"
          maxlength="500"
          class="input text-xs w-56"
          :placeholder="t('torrents.detail.rejectReason')"
          :aria-label="t('torrents.detail.rejectReason')"
        />
        <button type="button" class="btn btn-secondary text-xs hover:!text-danger" :disabled="reviewing" @click="review('reject')">
          <Icon name="ph:x" aria-hidden="true" />{{ t('common.reject') }}
        </button>
        <span v-if="torrent.strictHold">{{ t('protection.storage') }}</span>
        <button v-else type="button" class="btn btn-primary text-xs" :disabled="reviewing" @click="review('approve')">
          <Icon name="ph:check" aria-hidden="true" />{{ t('common.approve') }}
        </button>
      </template>
      <p v-if="reviewError" class="w-full text-sm text-danger" role="alert">{{ reviewError }}</p>
    </section>

    <!-- Swarm -->
    <details v-if="torrent.federated && torrent.isApproved && torrent.isActive && !torrent.stats.seeders"
      class="card p-4 text-sm" data-local-seed>
      <summary class="cursor-pointer font-medium">{{ t('monitor.noSeed') }}</summary>
      <p class="mt-2 text-text-secondary">{{ t('monitor.seed') }}</p>
    </details>
    <section class="card grid grid-cols-3 divide-x rtl:divide-x-reverse divide-border" :aria-label="t('torrents.detail.swarm')">
      <div class="p-4">
        <p class="text-xs text-text-muted">{{ t('common.seeders') }}</p>
        <p class="num text-2xl font-medium mt-1" :class="torrent.stats.seeders ? 'text-seed' : 'text-text-muted'">{{ torrent.stats.seeders }}</p>
      </div>
      <div class="p-4">
        <p class="text-xs text-text-muted">{{ t('common.leechers') }}</p>
        <p class="num text-2xl font-medium mt-1" :class="torrent.stats.leechers ? 'text-leech' : 'text-text-muted'">{{ torrent.stats.leechers }}</p>
      </div>
      <div class="p-4">
        <p class="text-xs text-text-muted">{{ t('common.completed') }}</p>
        <p class="num text-2xl font-medium mt-1">{{ torrent.stats.completed }}</p>
      </div>
      <div class="col-span-3 !border-s-0 h-1 flex bg-bg-hover" aria-hidden="true">
        <template v-if="torrent.stats.seeders + torrent.stats.leechers > 0">
          <span class="bg-seed" :style="{ width: `${seedShare}%` }" />
          <span class="bg-leech flex-1" />
        </template>
      </div>
    </section>

    <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div class="lg:col-span-2 space-y-6 min-w-0">
        <!-- Description -->
        <section v-if="torrent.description" class="card">
          <h2 class="card-header text-sm font-medium">{{ t('common.description') }}</h2>
          <div class="card-body">
            <ClientOnly>
              <div class="description-content text-sm leading-6 text-text-secondary" v-html="renderedDescription" />
            </ClientOnly>
          </div>
        </section>

        <!-- Comments -->
        <section id="comments" class="card">
          <h2 class="card-header text-sm font-medium">
            {{ t('torrents.detail.comments', { n: torrent.commentPagination.total }, torrent.commentPagination.total) }}
          </h2>
          <ul v-if="torrent.comments.length" class="divide-y divide-border">
            <li v-for="comment in torrent.comments" :id="`comment-${comment.id}`" :key="comment.id" class="px-4 py-3 group">
              <div class="flex flex-wrap items-baseline gap-2">
                <NuxtLink v-if="comment.author" :to="`/users/${comment.author.id}`" class="min-w-0 break-words text-sm font-medium hover:underline underline-offset-2">{{ comment.author.username }}</NuxtLink>
                <span class="text-xs text-text-muted" :title="formatDate(comment.createdAt)">{{ formatAge(comment.createdAt) }}</span>
                <span v-if="comment.updatedAt && comment.updatedAt !== comment.createdAt" class="text-xs text-text-muted">{{ t('torrents.detail.edited') }}</span>
                <div class="ms-auto flex shrink-0 gap-2">
                  <button
                    v-if="comment.author"
                    type="button"
                    class="tap p-1 rounded text-text-muted hover:text-text-primary opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100"
                    :title="t('replies.replyTo', { name: comment.author.username })"
                    :aria-label="t('replies.replyTo', { name: comment.author.username })"
                    @click="startReply(comment.id, comment.author.username)"
                  >
                    <Icon name="ph:arrow-bend-up-left" class="block text-sm rtl:-scale-x-100" />
                  </button>
                  <button
                    v-if="canEditComment(comment)"
                    type="button"
                    class="tap p-1 rounded text-text-muted hover:text-text-primary opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100"
                    :title="t('common.edit')"
                    :aria-label="t('common.edit')"
                    @click="startCommentEdit(comment)"
                  >
                    <Icon name="ph:pencil-simple" class="block text-sm" />
                  </button>
                  <button
                    v-if="canDeleteComment(comment)"
                    type="button"
                    class="tap p-1 rounded text-text-muted hover:text-danger opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100"
                    :title="t('common.delete')"
                    :aria-label="t('common.delete')"
                    @click="deleteComment(comment.id)"
                  >
                    <Icon name="ph:trash" class="block text-sm" />
                  </button>
                </div>
              </div>
              <ReplyQuote v-if="comment.quote" :quote="comment.quote" class="mt-1" :to="{ query: { ...route.query, commentsPage: comment.quote.page }, hash: `#comment-${comment.quote.id}` }"
                @click="jump(`comment-${comment.quote.id}`)" />
              <form v-if="editingComment === comment.id" class="mt-2 space-y-2" @submit.prevent="saveCommentEdit(comment.id)">
                <textarea v-model="commentDraft" rows="3" maxlength="5000" class="input w-full resize-y" :aria-label="t('common.edit')" />
                <div class="flex justify-end gap-2">
                  <button type="button" class="btn btn-ghost text-xs" @click="editingComment = null">{{ t('common.cancel') }}</button>
                  <button type="submit" class="btn btn-secondary text-xs" :disabled="!commentDraft.trim()">{{ t('common.save') }}</button>
                </div>
              </form>
              <p v-else class="mt-1 text-sm text-text-secondary whitespace-pre-wrap break-words"><MentionText :text="comment.content" /></p>
            </li>
          </ul>
          <ListPagination v-model:page="commentsPage" class="px-4" :pages="torrent.commentPagination.pages" anchor="comments" />
          <form class="p-4 border-t border-border first:border-t-0" @submit.prevent="postComment">
            <ReplyingTo class="mb-2" :name="replyingTo?.name" @cancel="replyingTo = null" />
            <label class="sr-only" for="comment-body">{{ t('torrents.detail.commentPlaceholder') }}</label>
            <MentionSuggestions v-model="newComment" :field="commentField" />
            <textarea
              id="comment-body"
              ref="commentField"
              v-model="newComment"
              rows="3"
              maxlength="5000"
              class="input w-full resize-y"
              :placeholder="t('torrents.detail.commentPlaceholder')"
            />
            <div class="mt-2 flex items-center justify-between gap-3">
              <p v-if="commentError" class="text-sm text-danger" role="alert">{{ commentError }}</p>
              <button type="submit" class="btn btn-secondary ms-auto" :disabled="posting || !newComment.trim()">
                {{ t('torrents.detail.postComment') }}
              </button>
            </div>
          </form>
        </section>
      </div>

      <aside class="space-y-6">
        <!-- Details -->
        <section class="card">
          <h2 class="card-header text-sm font-medium">{{ t('torrents.detail.details') }}</h2>
          <dl class="card-body space-y-3 text-sm">
            <div>
              <dt class="text-xs text-text-muted">{{ t('torrents.detail.infoHash') }}</dt>
              <dd class="flex items-center gap-2 mt-0.5">
                <code class="num text-xs text-text-secondary break-all">{{ torrent.infoHash }}</code>
                <button type="button" class="tap p-1 rounded btn-ghost shrink-0" :title="copied ? t('shell.user.copied') : t('torrents.detail.copyHash')" :aria-label="t('torrents.detail.copyHash')" @click="copyHash">
                  <Icon :name="copied ? 'ph:check' : 'ph:copy'" class="block text-sm" />
                </button>
              </dd>
            </div>
            <div>
              <dt class="text-xs text-text-muted">{{ t('torrents.detail.createdAt') }}</dt>
              <dd class="mt-0.5 text-text-secondary">{{ formatDate(torrent.createdAt) }}</dd>
            </div>
            <div>
              <dt class="text-xs text-text-muted">{{ t('torrents.detail.totalSize') }}</dt>
              <dd class="mt-0.5 num text-text-secondary">{{ formatSize(torrent.size) }}</dd>
            </div>
          </dl>
        </section>

        <!-- Peers -->
        <details class="card group/peers">
          <summary class="card-header cursor-pointer list-none text-sm font-medium">
            <span>{{ t('torrents.detail.activeSwarm', { count: torrent.peers.length }) }}</span>
            <Icon name="ph:caret-down" class="text-text-muted transition-transform group-open/peers:rotate-180" aria-hidden="true" />
          </summary>
          <p v-if="!torrent.peers.length" class="card-body text-sm text-text-muted">{{ t('torrents.detail.noPeers') }}</p>
          <ul v-else class="divide-y divide-border max-h-80 overflow-y-auto">
            <li v-for="peer in torrent.peers" :key="peer.id" class="px-4 py-2 flex items-center gap-3 text-xs">
              <span class="w-1.5 h-1.5 rounded-full shrink-0" :class="peer.isSeeder ? 'bg-seed' : 'bg-leech'" aria-hidden="true" />
              <span class="num text-text-muted truncate">{{ peer.id.slice(0, 10) }}…</span>
              <span class="ms-auto text-text-muted">{{ peer.isSeeder ? t('torrents.detail.seeder') : t('torrents.detail.leecher') }}</span>
              <span class="num text-text-muted w-14 text-end">{{ formatAge(peer.lastSeen) }}</span>
            </li>
          </ul>
        </details>
      </aside>
    </div>

    <EditTorrentModal :is-open="showEditModal" :torrent="editableTorrent" @close="showEditModal = false" @saved="refresh" />
    <TransferTorrentModal v-if="canTransfer" :is-open="showTransfer" :hash="torrent.infoHash" :name="torrent.name" @close="showTransfer = false" @saved="refresh" />
    <ReportModal :is-open="showReport" target-type="torrent" :target-id="torrent.id" @close="showReport = false" @submitted="showReport = false" />

    <!-- Delete confirmation -->
    <Teleport to="body">
      <div
        v-if="showDeleteConfirm"
        class="fixed inset-0 z-50 flex items-center justify-center bg-scrim/60 p-4"
        @click.self="showDeleteConfirm = false"
      >
        <div class="card w-full max-w-sm shadow-2xl" role="alertdialog" aria-modal="true" :aria-label="t('torrents.detail.confirmDeleteTitle')">
          <div class="card-body space-y-3">
            <h2 class="text-base font-semibold">{{ t('torrents.detail.confirmDeleteTitle') }}</h2>
            <p class="text-sm text-text-secondary">{{ t('torrents.detail.confirmDeleteText') }}</p>
            <p class="num text-xs text-text-muted truncate">{{ torrent.name }}</p>
            <p v-if="deleteError" class="text-sm text-danger" role="alert">{{ deleteError }}</p>
            <div class="flex justify-end gap-2 pt-1">
              <button type="button" class="btn btn-secondary" :disabled="isDeleting" @click="showDeleteConfirm = false">{{ t('common.cancel') }}</button>
              <button type="button" class="btn bg-danger text-paper hover:bg-danger/85" :disabled="isDeleting" @click="deleteTorrent">
                <Icon v-if="isDeleting" name="ph:circle-notch" class="animate-spin" aria-hidden="true" />
                {{ isDeleting ? t('common.deleting') : t('common.delete') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { canEditContent } from '~~/shared/utils/contentRights';
interface Peer {
  id: string;
  port: number;
  isSeeder: boolean;
  uploaded: number;
  downloaded: number;
  lastSeen: string;
}
interface Category {
  id: string;
  name: string;
  slug: string;
  newznabId?: number | null;
}
interface Comment {
  id: string;
  content: string;
  createdAt: string;
  updatedAt?: string;
  authorId: string;
  author: { id: string; username: string } | null;
  quote?: import('~~/shared/utils/replies').Quote;
}
interface TorrentDetail {
  versions?: import('~~/shared/utils/mediaVersions').Version[];
  id: string;
  infoHash: string;
  name: string;
  size: number;
  description: string | null;
  uploaderId: string | null;
  thanks: { count: number; mine: boolean };
  federated: boolean;
  freeleechToken: { balance: number; expiresAt: number | null };
  playerEnabled: boolean;
  canDownload: boolean;
  downloadRoleIds: string[];
  strictHold: boolean;
  uploader: { id: string; username: string } | null;
  categoryId: string | null;
  category: Category | null;
  imdbId: string | null;
  tmdbId: number | null;
  tvdbId: number | null;
  poster: string | null;
  banner: string | null;
  isApproved: boolean;
  isActive: boolean;
  createdAt: string;
  tags: { id: string; name: string }[];
  comments: Comment[];
  commentPagination: { total: number; pages: number };
  stats: { seeders: number; leechers: number; completed: number };
  peers: Peer[];
}

const { t } = useI18n();
const route = useRoute();
const backToList = ref('/torrents');
onMounted(() => {
  const previous = window.history.state?.back;
  if (typeof previous === 'string' && previous.startsWith('/torrents?')) backToList.value = previous;
});
const hash = route.params.hash as string;

const { page: commentsPage, clampPage } = useListPage('commentsPage');
const { data: torrent, error, refresh } = await useFetch<TorrentDetail>(`/api/torrents/${hash}`, {
  query: { commentsPage },
  $fetch: usePageFetch(),
});
clampPage(() => torrent.value?.commentPagination.pages);
if (error.value || !torrent.value) {
  throw createError({ statusCode: 404, message: t('torrents.detail.notFound') });
}
useHead({ title: () => torrent.value?.name ?? '' });

const { user } = useUserSession();
const playerOpen = ref(route.query.player === '1');
const playerReady = ref(false);
const downloadHint = ref<{ dismiss: () => void } | null>(null);
const isStaff = computed(() => Boolean(user.value?.isAdmin || user.value?.isModerator));
const canEdit = computed(() => Boolean(user.value && (torrent.value?.uploaderId === user.value.id || isStaff.value)));
// Imported listings belong to no member
const canTransfer = computed(() => Boolean(user.value?.isAdmin && torrent.value && !torrent.value.federated));
const canDeleteComment = (comment: Comment) => Boolean(user.value && (comment.authorId === user.value.id || isStaff.value));
const canEditComment = (comment: Comment) => canEditContent(user.value, comment);

const showEditModal = ref(false);
const showTransfer = ref(false);
const showReport = ref(false);
const showDeleteConfirm = ref(false);
const isDeleting = ref(false);
const deleteError = ref<string | null>(null);
const copied = ref(false);

const seedShare = computed(() => {
  const { seeders, leechers } = torrent.value!.stats;
  return seeders + leechers > 0 ? Math.round((seeders / (seeders + leechers)) * 100) : 0;
});

const editableTorrent = computed(() => ({
  infoHash: torrent.value?.infoHash || '',
  name: torrent.value?.name || '',
  description: torrent.value?.description || null,
  categoryId: torrent.value?.categoryId || null,
  imdbId: torrent.value?.imdbId ?? null,
  tmdbId: torrent.value?.tmdbId ?? null,
  tvdbId: torrent.value?.tvdbId ?? null,
  poster: torrent.value?.poster ?? null,
  banner: torrent.value?.banner ?? null,
  tagIds: torrent.value?.tags.map(tag => tag.id) ?? [],
  downloadRoleIds: torrent.value?.downloadRoleIds ?? [],
}));

const externalLinks = computed(() => {
  const tor = torrent.value;
  if (!tor) return [];
  const links: { label: string; href: string }[] = [];
  if (tor.imdbId) links.push({ label: 'IMDb', href: imdbUrl(tor.imdbId) });
  if (tor.tmdbId) {
    // Torznab TV categories are 5000-5999
    const newznabId = tor.category?.newznabId ?? 0;
    const kind = tor.tvdbId || (newznabId >= 5000 && newznabId < 6000) ? 'tv' : 'movie';
    links.push({ label: 'TMDb', href: tmdbUrl(tor.tmdbId, kind) });
  }
  if (tor.tvdbId) links.push({ label: 'TheTVDB', href: tvdbUrl(tor.tvdbId) });
  return links;
});

// Links and images to other sites: admin setting (Security tab)
const descriptionPolicy = useDescriptionPolicy();
const renderedDescription = computed(() => renderDescription(torrent.value?.description, descriptionPolicy.value));

async function copyHash() {
  await navigator.clipboard.writeText(torrent.value!.infoHash).catch(() => {});
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}

// Comments
const newComment = ref('');
const posting = ref(false);
const commentError = ref<string | null>(null);
const commentField = ref<HTMLTextAreaElement | null>(null);
const replyingTo = ref<{ id: string; name: string } | null>(null);
const jump = useReplyJump(() => torrent.value);

function startReply(id: string, name: string) {
  replyingTo.value = { id, name };
  commentField.value?.focus();
}

async function postComment() {
  if (!newComment.value.trim()) return;
  posting.value = true;
  const reply = replyingTo.value;
  commentError.value = null;
  try {
    await $fetch(`/api/torrents/${hash}/comments`, { method: 'POST', body: { content: newComment.value.trim(), replyTo: reply?.id } });
    notifyTrophyProgress();
    newComment.value = '';
    // Unless another message was picked meanwhile
    if (replyingTo.value === reply) replyingTo.value = null;
    if (commentsPage.value !== 1) commentsPage.value = 1;
    else await refresh();
  } catch (err) {
    commentError.value = (err as { data?: { message?: string } }).data?.message ?? t('torrents.detail.commentFailed');
  } finally {
    posting.value = false;
  }
}

async function deleteComment(id: string) {
  if (!await requestConfirmation(t('torrents.detail.confirmDeleteComment'))) return;
  commentError.value = null;
  try {
    await $fetch(`/api/torrents/comments/${id}`, { method: 'DELETE' });
  } catch (err) {
    commentError.value = (err as { data?: { message?: string } }).data?.message ?? t('torrents.detail.commentDeleteFailed');
  }
  // Refresh either way: a 404 usually means someone else already deleted it
  await refresh();
}

const editingComment = ref<string | null>(null);
const commentDraft = ref('');
// A slow save only closes the editor it was sent from
let commentSession = 0;

function startCommentEdit(comment: Comment) {
  commentSession++;
  editingComment.value = comment.id;
  commentDraft.value = comment.content;
}

async function saveCommentEdit(id: string) {
  const session = commentSession;
  commentError.value = null;
  try {
    await $fetch(`/api/torrents/comments/${id}`, { method: 'PATCH', body: { content: commentDraft.value.trim() } });
    if (session === commentSession) editingComment.value = null;
    await refresh();
  } catch (err) {
    commentError.value = (err as { data?: { message?: string } }).data?.message ?? t('torrents.detail.commentFailed');
  }
}

// Pending review (staff)
const rejectReason = ref('');
const reviewing = ref(false);
const reviewError = ref<string | null>(null);

async function review(decision: 'approve' | 'reject') {
  if (decision === 'reject' && !await requestConfirmation(t('torrents.detail.confirmReject'))) return;
  reviewing.value = true;
  reviewError.value = null;
  try {
    await $fetch(`/api/mod/torrents/${torrent.value!.infoHash}/${decision}`, {
      method: 'POST',
      body: decision === 'reject' ? { reason: rejectReason.value.trim() || undefined } : {},
    });
    if (decision === 'reject') await navigateTo('/torrents');
    else await refresh();
  } catch (err) {
    reviewError.value = (err as { data?: { message?: string } }).data?.message ?? t('torrents.detail.reviewFailed');
  } finally {
    reviewing.value = false;
  }
}

// Delete torrent
function confirmDelete() {
  deleteError.value = null;
  showDeleteConfirm.value = true;
}

async function deleteTorrent() {
  isDeleting.value = true;
  deleteError.value = null;
  try {
    await $fetch(`/api/torrents/${torrent.value!.infoHash}`, { method: 'DELETE' });
    navigateTo('/torrents');
  } catch (err) {
    deleteError.value = (err as { data?: { message?: string } }).data?.message ?? t('torrents.detail.deleteFailed');
  } finally {
    isDeleting.value = false;
  }
}
</script>

<style scoped>
.description-content :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: 4px;
  border: 1px solid rgb(var(--line));
}
.description-content :deep(p),
.description-content :deep(ul),
.description-content :deep(ol),
.description-content :deep(blockquote),
.description-content :deep(pre) {
  margin-bottom: 0.75rem;
}
.description-content :deep(:last-child) {
  margin-bottom: 0;
}
.description-content :deep(a) {
  color: rgb(var(--ink));
  text-decoration: underline;
  text-underline-offset: 2px;
}
/* Link to another site, blocked by the admin setting: plain text */
.description-content :deep(a:not([href])) {
  color: inherit;
  text-decoration: none;
}
.description-content :deep(strong) {
  color: rgb(var(--ink));
  font-weight: 600;
}
.description-content :deep(ul),
.description-content :deep(ol) {
  padding-inline-start: 1.25rem;
  list-style: revert;
}
.description-content :deep(code) {
  font-family: 'IBM Plex Mono', monospace;
  font-size: 0.85em;
}
.description-content :deep(blockquote) {
  border-inline-start: 2px solid rgb(var(--line-strong));
  padding-inline-start: 0.75rem;
}
/* BBCode: screenshots side by side, spoilers, MediaInfo report */
.description-content :deep(a > img) {
  display: inline-block;
  margin: 0.25rem;
  vertical-align: middle;
}
.description-content :deep(details) {
  margin-bottom: 0.75rem;
  border: 1px solid rgb(var(--line));
  border-radius: 4px;
  padding: 0.5rem 0.75rem;
}
.description-content :deep(summary) {
  cursor: pointer;
  font-weight: 600;
  color: rgb(var(--ink));
}
.description-content :deep(details[open] > summary) {
  margin-bottom: 0.5rem;
}
.description-content :deep(pre) {
  overflow-x: auto;
  white-space: pre;
  font-size: 0.8em;
  line-height: 1.4;
}
.description-content :deep(cite) {
  display: block;
  font-style: normal;
  font-weight: 600;
}
</style>

<style scoped>
.panorama { height:clamp(170px,24vw,365px); border-radius:var(--room-radius,12px); overflow:hidden; mask-image:linear-gradient(black 58%,transparent) }
.release-heading { position:relative; isolation:isolate; padding:var(--inset); background:linear-gradient(120deg,var(--wash),transparent 75%),rgb(var(--surface)/.9); border-radius:var(--room-radius,12px); border:1px solid rgb(var(--line)); backdrop-filter:blur(16px) }
.panorama + .release-heading { margin-top:clamp(-112px,-7vw,-50px) }
.release-heading img { box-shadow:0 6px 24px #0004; border-radius:10px }
@media(min-width:700px) { .panorama + .release-heading img { margin-top:-54px } }
</style>
