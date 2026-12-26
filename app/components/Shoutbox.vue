<template>
  <p v-if="disabled && !embedded" class="card p-5 text-text-secondary" role="status">{{ t('shoutbox.title') }} · {{ t('common.disabled') }}</p>
  <section v-else-if="!disabled" ref="root" class="chat" :class="{ embedded }" :aria-label="t('shoutbox.title')">
    <aside class="rooms card">
      <component :is="embedded ? 'h2' : 'h1'" class="room-title flex items-center gap-2 font-semibold text-xl">
        <Icon name="ph:chats-circle-duotone" class="text-free text-2xl" />
        {{ t('shoutbox.title') }}
      </component>
      <p class="room-label text-xs font-medium text-text-muted">{{ t('shoutbox.channels') }}</p>
      <nav :aria-label="t('shoutbox.channels')">
        <button v-for="c in channels" :key="c.id" type="button" class="room"
          :aria-pressed="c.id === activeId" :aria-label="c.name"
          :title="c.description ?? undefined" @click="selectChannel(c.id)">
          <Icon :name="channelIcon(c)" class="room-icon" />
          <span class="min-w-0">
            <strong class="block truncate text-sm font-medium">{{ c.name }}</strong>
            <span v-if="c.description" class="block text-xs truncate text-text-muted">{{ c.description }}</span>
          </span>
          <Icon v-if="!c.canWrite" name="ph:lock-simple" :aria-label="t('shoutbox.readOnly')" class="ms-auto shrink-0" />
        </button>
      </nav>
    </aside>
    <div class="conversation card">
      <header v-if="active" class="flex items-center gap-3 border-b border-border">
        <span class="channel-mark"><Icon :name="channelIcon(active)" /></span>
        <div class="min-w-0">
          <h2 class="font-semibold truncate">{{ active.name }}</h2>
          <p v-if="active.description" class="text-xs text-text-secondary truncate">{{ active.description }}</p>
        </div>
        <button v-if="!stickToBottom" class="btn btn-secondary ms-auto" type="button"
          :aria-label="t('shoutbox.latest')" :title="t('shoutbox.latest')" @click="scrollToBottom">
          <Icon name="ph:arrow-down" />
        </button>
      </header>

      <!-- Messages -->
      <div ref="scroller" class="feed flex-1 overflow-y-auto px-3 py-2" aria-live="polite" @scroll="onScroll">
        <p v-if="loadError" class="text-sm text-danger p-3" role="alert">{{ loadError }}</p>
        <template v-else-if="feed">
          <div v-if="feed.hasMore" class="text-center py-2">
            <button type="button" class="btn btn-ghost text-xs" :disabled="loadingOlder" @click="loadOlder">{{ t('shoutbox.loadEarlier') }}</button>
          </div>
          <p v-if="!feed.messages.length" class="text-sm text-text-muted p-3">{{ t('shoutbox.empty') }}</p>
          <article
            v-for="m in feed.messages"
            :id="`shout-${m.id}`"
            :key="m.id"
            class="group relative flex gap-3 rounded px-2 py-2.5 hover:bg-bg-hover/50"
          >
            <span v-if="m.release" class="release-mark"><Icon name="ph:sparkle" /></span>
            <MemberPortrait v-else-if="m.author.outfit?.avatar_frame || m.author.icon" compact
              :ring="m.author.outfit?.avatar_frame" :name="m.author.username" :url="m.author.avatarUrl"
              :icon="m.author.icon" :image="m.author.image" />
            <UserAvatar v-else :name="m.author.username" :url="m.author.avatarUrl" size="md"
              :style="m.author.avatarUrl ? undefined : avatarStyle(m.author.username)" />
            <div class="min-w-0 flex-1">
              <p v-if="m.release" class="text-sm text-text-primary leading-relaxed [overflow-wrap:anywhere]">
                <i18n-t :keypath="m.release.uploader ? 'shoutbox.release.by' : 'shoutbox.release.new'" scope="global">
                  <template #torrent>
                    <NuxtLink :to="`/torrents/${m.release.infoHash}`" class="font-medium hover:underline underline-offset-2"><bdi>{{ m.release.name }}</bdi></NuxtLink>
                  </template>
                  <template v-if="m.release.uploader" #uploader>
                    <NuxtLink :to="`/users/${m.release.uploader.id}`" class="font-medium hover:underline underline-offset-2"><bdi>{{ m.release.uploader.username }}</bdi></NuxtLink>
                  </template>
                </i18n-t>
                <time class="num text-2xs text-text-muted ms-2" :datetime="m.createdAt" :title="formatFull(m.createdAt)">{{ formatTime(m.createdAt) }}</time>
              </p>
              <div v-else class="flex flex-wrap items-center gap-2" :class="m.author.staffRole">
                <NuxtLink
                  :to="`/users/${m.author.id}`"
                  class="text-sm font-medium hover:underline underline-offset-2 truncate"
                ><span v-if="m.author.staffRole" class="staff-name">{{ m.author.username }}</span>
                  <MemberName v-else :value="m.author.outfit?.name_color" :fallback="m.author.color">{{ m.author.username }}</MemberName>
                </NuxtLink>
                <span v-if="m.author.staffRole" class="staff-mark">
                  <Icon :name="m.author.staffRole==='admin'?'ph:crown-fill':'ph:shield-check-fill'" />
                  {{ t('common.'+m.author.staffRole) }}
                </span>
                <time class="num text-2xs text-text-muted shrink-0" :datetime="m.createdAt" :title="formatFull(m.createdAt)">{{ formatTime(m.createdAt) }}</time>
              </div>
              <ReplyQuote v-if="m.quote" :quote="m.quote" class="mt-1" @click="showOriginal(m.quote.id)" />
              <!-- Plain text: interpolated, never rendered as HTML -->
              <p v-if="m.body !== null && !m.release" class="text-sm text-text-primary whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed mt-0.5"><MentionText :text="m.body" :everyone="m.author.isStaff" /></p>
              <p v-else-if="m.body === null" class="text-sm italic text-text-muted">
                {{ m.deleted === 'moderation' ? t('shoutbox.deletedByModeration') : t('shoutbox.deleted') }}
              </p>

              <!-- Reactions -->
              <div v-if="m.body !== null && (m.reactions.length || feed.canReact)" class="reactions flex flex-wrap items-center gap-1" :class="{ empty: !m.reactions.length }">
                <button
                  v-for="r in m.reactions"
                  :key="r.emoji"
                  type="button"
                  class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors"
                  :class="r.mine ? 'border-text-secondary bg-bg-hover' : 'border-border hover:bg-bg-hover/60'"
                  :disabled="!feed.canReact"
                  :aria-pressed="r.mine"
                  :aria-label="t('shoutbox.reactionLabel', { emoji: r.emoji, n: r.count }, r.count)"
                  @click="react(m.id, r.emoji)"
                >
                  <span>{{ r.emoji }}</span><span class="num text-text-muted">{{ r.count }}</span>
                </button>
                <button
                  v-if="feed.canReact"
                  type="button"
                  class="react rounded-full border border-border px-1.5 py-0.5 text-xs text-text-muted hover:text-text-primary transition-opacity"
                  :class="pickerFor === m.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'"
                  :aria-label="t('shoutbox.addReaction')"
                  :aria-expanded="pickerFor === m.id"
                  @click="pickerFor = pickerFor === m.id ? null : m.id"
                >
                  <Icon name="ph:smiley" class="block" aria-hidden="true" />
                </button>
              </div>
              <!-- Inline, not a popover: the scrolling list would clip it -->
              <div v-if="pickerFor === m.id" class="mt-1.5 card p-2 w-60 max-w-full">
                <div class="grid grid-cols-8 gap-0.5">
                  <button
                    v-for="emoji in QUICK_EMOJIS"
                    :key="emoji"
                    type="button"
                    class="rounded hover:bg-bg-hover p-0.5 text-base"
                    @click="react(m.id, emoji)"
                  >{{ emoji }}</button>
                </div>
                <form class="flex gap-1 mt-2" @submit.prevent="react(m.id, customEmoji)">
                  <input v-model="customEmoji" type="text" maxlength="32" class="input min-w-0 flex-1 !py-1 text-sm" :placeholder="t('shoutbox.otherEmoji')" :aria-label="t('shoutbox.otherEmoji')" />
                  <button type="submit" class="btn btn-secondary !py-1 !px-2 text-xs" :disabled="!customEmoji.trim()">{{ t('common.confirm') }}</button>
                </form>
              </div>

              <!-- Moderation: mute form -->
              <form v-if="muteFor === m.id" class="flex flex-wrap items-center gap-2 mt-2 p-2 rounded border border-border bg-bg-primary" @submit.prevent="mute(m.author.id)">
                <select v-model.number="muteMinutes" class="input !py-1 text-xs" :aria-label="t('shoutbox.muteDuration')">
                  <option v-for="d in MUTE_DURATIONS" :key="d" :value="d">{{ t(`shoutbox.durations.${d}`) }}</option>
                </select>
                <input v-model="muteReason" type="text" maxlength="200" class="input flex-1 min-w-[8rem] !py-1 text-xs" :placeholder="t('shoutbox.muteReason')" />
                <button type="submit" class="btn btn-primary !py-1 !px-2 text-xs">{{ t('shoutbox.mute') }}</button>
                <button type="button" class="btn btn-ghost !py-1 !px-2 text-xs" @click="muteFor = null">{{ t('shoutbox.cancel') }}</button>
              </form>
            </div>

            <!-- Message actions -->
            <div v-if="canReply(m) || m.canDelete || canMute(m)" class="message-tools absolute end-1 top-1 flex gap-0.5 card px-1 py-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
              <button
                v-if="canReply(m)"
                type="button"
                class="p-1 rounded btn-ghost"
                :title="t('replies.replyTo', { name: m.author.username })"
                :aria-label="t('replies.replyTo', { name: m.author.username })"
                @click="startReply(m)"
              >
                <Icon name="ph:arrow-bend-up-left" class="block text-xs rtl:-scale-x-100" />
              </button>
              <button
                v-if="canMute(m)"
                type="button"
                class="p-1 rounded btn-ghost"
                :title="t('shoutbox.muteUser', { name: m.author.username })"
                :aria-label="t('shoutbox.muteUser', { name: m.author.username })"
                @click="openMute(m.id)"
              >
                <Icon name="ph:speaker-simple-slash" class="block text-xs" />
              </button>
              <button
                v-if="m.canDelete"
                type="button"
                class="p-1 rounded btn-ghost"
                :title="t('shoutbox.delete')"
                :aria-label="t('shoutbox.delete')"
                @click="remove(m.id)"
              >
                <Icon name="ph:trash" class="block text-xs" />
              </button>
            </div>
          </article>
        </template>
      </div>

      <!-- Compose -->
      <div class="composer shrink-0 border-t border-border p-3">
        <p v-if="mutedUntil" class="text-sm text-text-muted px-1 py-1.5">
          <Icon name="ph:speaker-simple-slash" class="me-1 -mt-0.5" aria-hidden="true" />{{ t('shoutbox.mutedUntil', { date: formatFull(mutedUntil) }) }}
        </p>
        <p v-else-if="active && !active.canWrite" class="text-sm text-text-muted px-1 py-1.5">{{ t('shoutbox.readOnly') }}</p>
        <ReplyingTo v-if="active?.canWrite && !mutedUntil" class="mb-2 px-1" :name="replyingTo?.name" @cancel="replyingTo = null" />
        <MentionSuggestions v-if="active?.canWrite && !mutedUntil" v-model="draft" :field="field" :all="Boolean(user?.isAdmin || user?.isModerator)" />
        <form v-if="active?.canWrite && !mutedUntil" class="flex items-end gap-2" @submit.prevent="send">
          <textarea
            ref="field"
            v-model="draft"
            rows="1"
            class="input flex-1 min-w-0 resize-none max-h-28"
            :placeholder="t('shoutbox.placeholder', { channel: active.name })"
            :maxlength="MAX_LENGTH"
            :aria-label="t('shoutbox.placeholder', { channel: active.name })"
            @input="autoGrow"
            @keydown.enter.exact.prevent="send"
            @keydown.esc="replyingTo = null"
          />
          <button type="submit" class="btn btn-primary shrink-0" :disabled="sending || !draft.trim()" :aria-label="t('shoutbox.send')">
            <Icon name="ph:paper-plane-right-fill" class="rtl:-scale-x-100" aria-hidden="true" />
          </button>
        </form>
        <p v-if="error" class="text-sm text-danger mt-1.5 px-1" role="alert">{{ error }}</p>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useElementVisibility } from '@vueuse/core';
import { createPollSchedule } from '~/utils/polling';

interface Channel {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  canWrite: boolean;
  canReact: boolean;
}
interface Reaction {
  emoji: string;
  count: number;
  mine: boolean;
}
interface Shout {
  id: string;
  body: string | null;
  createdAt: string;
  deleted: 'author' | 'moderation' | null;
  author: { id: string; username: string; avatarUrl: string | null; color: string | null; isStaff: boolean;
    staffRole: 'admin'|'moderator'|null; outfit?: import('~~/shared/utils/cosmetics').Outfit; icon?:number; image?:string|null };
  reactions: Reaction[];
  /** Announcement of a new torrent, instead of a text */
  release?: { name: string; infoHash: string; uploader: { id: string; username: string } | null };
  quote?: import('~~/shared/utils/replies').Quote;
  canDelete: boolean;
}
interface Feed {
  messages: Shout[];
  hasMore: boolean;
  canWrite: boolean;
  canReact: boolean;
  canModerate: boolean;
}
type FeedResponse = { version: string | null } & ({ unchanged: true } | (Feed & { unchanged?: undefined }));

const MAX_LENGTH = 500;
// On the home page every open dashboard polls: ask half as often there
const props = defineProps<{ embedded?: boolean }>();
const POLL_MS = props.embedded ? 8000 : 4000;
const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🎉', '🔥', '👀', '🙏', '👏', '💯', '🚀', '🤔', '😍', '👎', '✅'];
const MUTE_DURATIONS = [10, 60, 1440, 10080] as const;
const STORAGE_KEY = 'shoutbox:channel';

const { t, locale } = useI18n();
const { user } = useUserSession();
const route = useRoute();

const disabled = ref(false);
const channels = ref<Channel[]>([]);
const mutedUntil = ref<string | null>(null);
const activeId = ref<string | null>(null);
const feed = ref<Feed | null>(null);
const version = ref<string | null>(null);
const loadError = ref('');
const error = ref('');
const draft = ref('');
const field = ref<HTMLTextAreaElement | null>(null);
const replyingTo = ref<{ id: string; name: string } | null>(null);
const sending = ref(false);
const loadingOlder = ref(false);
const pickerFor = ref<string | null>(null);
const customEmoji = ref('');
const muteFor = ref<string | null>(null);
const muteMinutes = ref<number>(60);
const muteReason = ref('');
const scroller = ref<HTMLElement | null>(null);
const stickToBottom = ref(true);

function channelIcon(channel: Channel) {
  if (channel.slug === 'announcements') return 'ph:megaphone-simple';
  if (channel.slug === 'general') return 'ph:chat-circle-dots';
  return 'ph:hash';
}

function avatarStyle(name: string) {
  const hue = Array.from(name).reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 0);
  return { background: `hsl(${hue} 52% 28%)`, color: `hsl(${hue} 95% 91%)` };
};

const active = computed(() => channels.value.find((c) => c.id === activeId.value) ?? null);

function apiError(err: unknown): string {
  return (err as { data?: { message?: string } }).data?.message ?? t('shoutbox.error');
}

function canMute(m: Shout): boolean {
  return Boolean(feed.value?.canModerate && !m.release && !m.author.isStaff && m.author.id !== user.value?.id);
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

async function loadChannels() {
  try {
    const data = await $fetch<{ channels: Channel[]; mutedUntil: string | null }>('/api/shoutbox/channels');
    if (disabled.value) {
      disabled.value = false;
      loadError.value = '';
      void refreshNuxtData('shared:/api/branding');
    }
    channels.value = data.channels;
    mutedUntil.value = data.mutedUntil;
    if (!channels.value.some((c) => c.id === activeId.value)) {
      let saved: string | null = null;
      try {
        saved = localStorage.getItem(STORAGE_KEY);
      } catch {
        // Storage unavailable: start on the first channel
      }
      activeId.value = channels.value.find((c) => c.slug === route.query.channel)?.id
        ?? channels.value.find((c) => c.id === saved)?.id ?? channels.value[0]?.id ?? null;
    }
  } catch (err) {
    // A missing channel can be a permissions change. Only a 404 for the
    // whole list means the feature is gone. Keep checking for a restart.
    if ((err as { statusCode?: number }).statusCode === 404) {
      if (disabled.value) return;
      disabled.value = true;
      feedPoll.reset();
      channels.value = [];
      activeId.value = null;
      feed.value = null;
      void refreshNuxtData('shared:/api/branding');
      return;
    }
    loadError.value = apiError(err);
  }
}

// Refresh changed profiles even in a quiet channel.
let lastFullFeed = 0;
const feedPoll = createPollSchedule(POLL_MS);
async function loadFeed(initial: boolean) {
  if (initial) feedPoll.reset();
  const channelId = activeId.value;
  if (!channelId) return;
  const request = feedPoll.start();
  let data: FeedResponse;
  try {
    data = await $fetch<FeedResponse>(`/api/shoutbox/channels/${channelId}/messages`, {
      query: initial || !version.value || Date.now()-lastFullFeed>60000 ? {} : { v: version.value },
    });
  } catch (err) {
    if (!feedPoll.finish(request) || channelId !== activeId.value) return;
    if (initial) loadError.value = apiError(err);
    // Channel deleted or no longer readable: refresh the list, which moves
    // the member to a channel they can see
    if ((err as { statusCode?: number }).statusCode === 404) loadChannels();
    return;
  }
  const unchanged = Boolean(data.version && data.version === version.value);
  if (!feedPoll.finish(request, unchanged) || channelId !== activeId.value || data.unchanged) return;
  lastFullFeed = Date.now();
  const keepOlder = feed.value && !initial ? olderThanPage(feed.value.messages, data.messages) : [];
  feed.value = { ...data, messages: [...keepOlder, ...data.messages] };
  version.value = data.version;
  loadError.value = '';
  if (initial || stickToBottom.value) scrollToBottom();
  if (initial) void showTarget();
}

/** Messages loaded with "earlier" that a refresh of the latest page would drop */
function olderThanPage(current: Shout[], page: Shout[]): Shout[] {
  const first = page[0];
  if (!first) return [];
  return current.filter((m) => m.createdAt < first.createdAt);
}

async function loadOlder() {
  const oldest = feed.value?.messages[0];
  const channelId = activeId.value;
  if (!feed.value || !oldest || !channelId) return;
  loadingOlder.value = true;
  const el = scroller.value;
  const fromBottom = el ? el.scrollHeight - el.scrollTop : 0;
  try {
    const data = await $fetch<Feed>(`/api/shoutbox/channels/${channelId}/messages`, {
      query: { before: oldest.createdAt },
    });
    // The member switched channel while this request was in flight
    if (channelId !== activeId.value || !feed.value) return;
    feed.value = { ...feed.value, hasMore: data.hasMore, messages: [...data.messages, ...feed.value.messages] };
    // Keep the message the member was looking at in place
    await nextTick();
    if (el) el.scrollTop = el.scrollHeight - fromBottom;
  } catch (err) {
    error.value = apiError(err);
  } finally {
    loadingOlder.value = false;
  }
}

function selectChannel(id: string) {
  if (id === activeId.value) return;
  activeId.value = id;
  const slug = channels.value.find(channel => channel.id === id)?.slug;
  if (slug && !props.embedded) navigateTo({ path: route.path, query: { ...route.query, channel: slug } }, { replace: true });
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Not remembered: fine
  }
}

// A banner can open the announcements channel while this page is already mounted.
watch(() => route.query.channel, slug => {
  const match = channels.value.find(channel => channel.slug === slug);
  if (match) activeId.value = match.id;
});

const drafts = new Map<string, { text: string; reply: typeof replyingTo.value }>();
watch(activeId, (next, previous) => {
  if (previous) drafts.set(previous, { text: draft.value, reply: replyingTo.value });
  const kept = next ? drafts.get(next) : undefined;
  draft.value = kept?.text ?? '';
  replyingTo.value = kept?.reply ?? null;
  stickToBottom.value = true;
  feed.value = null;
  version.value = null;
  pickerFor.value = null;
  muteFor.value = null;
  error.value = '';
  loadFeed(true);
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function send() {
  const body = draft.value.trim();
  if (!body || !activeId.value || sending.value) return;
  const channelId = activeId.value;
  const reply = replyingTo.value;
  sending.value = true;
  error.value = '';
  try {
    await $fetch(`/api/shoutbox/channels/${activeId.value}/messages`, { method: 'POST', body: { body, replyTo: reply?.id } });
    if (active.value?.slug === 'announcements') void refreshNuxtData('member-notices');
    drafts.delete(channelId);
    if (channelId !== activeId.value) return;
    draft.value = '';
    // Unless another message was picked meanwhile
    if (replyingTo.value === reply) replyingTo.value = null;
    stickToBottom.value = true;
    await loadFeed(false);
  } catch (err) {
    error.value = apiError(err);
    // Muted in the meantime: show the banner
    const until = (err as { data?: { data?: { mutedUntil?: string } } }).data?.data?.mutedUntil;
    if (until) mutedUntil.value = until;
  } finally {
    sending.value = false;
  }
}

const canReply = (m: Shout) => Boolean(m.body !== null && !m.release && feed.value?.canWrite && !mutedUntil.value);

function startReply(m: Shout) {
  replyingTo.value = { id: m.id, name: m.author.username };
  field.value?.focus();
}

/** The message a mention leads to: /shoutbox?channel=general#shout-<id> */
async function showTarget() {
  const id = props.embedded ? undefined : /^#shout-([\da-f-]{36})$/.exec(route.hash)?.[1];
  const slug = channels.value.find((channel) => channel.id === activeId.value)?.slug;
  if (!id || !feed.value || slug !== route.query.channel) return;
  await nextTick(); // After the scroll to the latest message
  await showOriginal(id);
}
watch(() => route.hash, showTarget);

/** Show the message a reply quotes, loading earlier ones when needed */
const MAX_LOOKBACK = 20;
async function showOriginal(id: string) {
  const channelId = activeId.value;
  for (let i = 0; i <= MAX_LOOKBACK; i++) {
    await nextTick();
    const element = document.getElementById(`shout-${id}`);
    if (element) return showMessage(element);
    const before = feed.value?.messages[0]?.id;
    if (i === MAX_LOOKBACK || !feed.value?.hasMore || loadingOlder.value) return;
    await loadOlder();
    // Failed, or the member moved to another channel
    if (channelId !== activeId.value || feed.value?.messages[0]?.id === before) return;
  }
}

async function react(messageId: string, emoji: string) {
  const value = emoji.trim();
  if (!value) return;
  pickerFor.value = null;
  customEmoji.value = '';
  try {
    await $fetch(`/api/shoutbox/messages/${messageId}/reactions`, { method: 'POST', body: { emoji: value } });
    await loadFeed(false);
  } catch (err) {
    error.value = apiError(err);
  }
}

async function remove(messageId: string) {
  try {
    await $fetch(`/api/shoutbox/messages/${messageId}`, { method: 'DELETE' });
    if (active.value?.slug === 'announcements') void refreshNuxtData('member-notices');
    await loadFeed(false);
  } catch (err) {
    error.value = apiError(err);
  }
}

function openMute(messageId: string) {
  muteFor.value = messageId;
  muteMinutes.value = 60;
  muteReason.value = '';
}

async function mute(userId: string) {
  try {
    await $fetch('/api/mod/shoutbox/mutes', {
      method: 'POST',
      body: { userId, minutes: muteMinutes.value, reason: muteReason.value || undefined },
    });
    muteFor.value = null;
  } catch (err) {
    error.value = apiError(err);
  }
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

function onScroll() {
  const el = scroller.value;
  if (el) stickToBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
}

async function scrollToBottom() {
  await nextTick();
  const el = scroller.value;
  if (el) el.scrollTop = el.scrollHeight;
}

function autoGrow(event: Event) {
  const el = event.target as HTMLTextAreaElement;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
}

const formatTime = (iso: string) => {
  const date = new Date(iso);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(locale.value, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const formatFull = (iso: string) =>
  new Date(iso).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' });

// ---------------------------------------------------------------------------
// Polling: only while the tab is visible; an unchanged channel costs an
// empty response
// ---------------------------------------------------------------------------

const root = ref<HTMLElement | null>(null);
// Embedded: nothing is asked until the block scrolls into view
const onScreen = useElementVisibility(root);
const watching = () => document.visibilityState === 'visible' && (!props.embedded || onScreen.value);
let poll: ReturnType<typeof setInterval> | undefined;
let channelsPoll: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  // Timers first: if the member leaves before the channels load, onUnmounted
  // still finds and clears them
  poll = setInterval(() => {
    if (!disabled.value && watching() && feedPoll.due()) loadFeed(false);
  }, POLL_MS);
  // Rights, new channels and mutes change rarely
  channelsPoll = setInterval(() => {
    if (watching() || (disabled.value && document.visibilityState === 'visible')) loadChannels();
  }, 60_000);
  if (!props.embedded) loadChannels();
});
watch(onScreen, (visible) => {
  if (props.embedded && visible && !channels.value.length) loadChannels();
});
onUnmounted(stopPolling);
function stopPolling() {
  feedPoll.reset();
  clearInterval(poll);
  clearInterval(channelsPoll);
}
</script>

<style scoped>
.release-mark { display:grid; place-items:center; flex:none; width:32px; height:32px; border-radius:999px; background:rgb(var(--free)/.12); color:rgb(var(--free)) }
.admin { --staff: light-dark(#ae2445,#ff8c83) }
.moderator { --staff: light-dark(#006a62,#4de5c3) }
.staff-name,.staff-mark { color:var(--staff); font-weight:700 }
.staff-mark { display:inline-flex; align-items:center; gap:4px; background:color-mix(in srgb,var(--staff) 12%,transparent); border-radius:5px; font-size:11px; padding:2px 6px }
.staff-mark .iconify { font-size:13px }
.chat { display:grid; grid-template-columns:clamp(210px,19vw,286px) minmax(0,1fr); gap:18px; height:calc(100dvh - 8rem); min-height:26rem }
.rooms,.conversation { min-height:0; display:flex; flex-direction:column; overflow:hidden }
.rooms { padding:14px; gap:8px }
.room-title { padding:8px 8px 20px; letter-spacing:-.03em }
.room-label { padding:0 10px 4px; letter-spacing:.06em; text-transform:uppercase }
.rooms nav { display:flex; flex-direction:column; gap:5px; overflow:auto }
.room { text-align:start; display:flex; align-items:center; gap:12px; padding:13px 10px; border-radius:var(--room-radius, var(--radius)); color:rgb(var(--ink-2)); transition:background .2s }
.room:hover { background:rgb(var(--hover)) }
.room[aria-pressed=true] { color:var(--site-tone,rgb(var(--free))); background:color-mix(in srgb,currentColor 12%,transparent) }
.room-icon { flex:none; font-size:20px }
.conversation header { padding:14px 22px; background:linear-gradient(110deg,rgb(var(--free)/.07),transparent 65%) }
.channel-mark { display:grid; flex:none; place-items:center; font-size:23px; width:42px; height:42px; border-radius:var(--room-radius,var(--radius)); background:rgb(var(--free)/.13); color:var(--site-tone,rgb(var(--free))) }
.feed { overscroll-behavior:contain; padding:16px; background:rgb(var(--bg)/.45) }
.feed article { border-radius:var(--room-radius,var(--radius)) }
.reactions:not(.empty) { margin-top:5px }
.reactions.empty .react { position:absolute; inset-inline-end:14px; bottom:6px; background:rgb(var(--raised)) }
.composer form { padding:6px; border-radius:var(--room-radius,var(--radius)); background:rgb(var(--bg)/.7); border:1px solid rgb(var(--line)); align-items:center }
.composer form:focus-within { border-color:var(--site-tone,rgb(var(--free))) }
.composer textarea { background:transparent; border:none; box-shadow:none; line-height:24px; padding:8px 10px }
.composer button { width:40px; height:40px; padding:0; font-size:19px }
@media (hover:none) {
  .feed .react,.feed .message-tools { opacity:1 }
  .feed .message-tools { position:static; align-self:start }
  .reactions.empty .react { position:static }
}
@media (max-width:767px) {
  .chat { display:flex; flex-direction:column; gap:10px; height:calc(100dvh - 6.5rem); min-height:20rem }
  .rooms { padding:6px; flex:none }
  .room-title,.room-label,.room .text-xs { display:none }
  .rooms nav { flex-direction:row }
  .room { max-width:85%; flex:none; gap:7px; padding:9px 12px }
  .conversation { flex:1 }
  .conversation header { padding:10px 12px }
  .feed { padding:8px 4px }
  .composer { padding:8px }
}

.chat.embedded { display:flex; flex-direction:column; gap:10px; height:var(--chat-height,32rem); min-height:0 }
.embedded .rooms { padding:8px 14px; flex:none; flex-direction:row; align-items:center; gap:16px }
.embedded .room-title { padding:0; font-size:16px; flex:none }
.embedded .room-label,.embedded .room .text-xs,.embedded .conversation header { display:none }
.embedded .rooms nav { flex-direction:row; min-width:0 }
.embedded .room { flex:none; gap:7px; padding:7px 11px }
.embedded .conversation { flex:1 }
</style>
