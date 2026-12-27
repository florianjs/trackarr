<template>
  <div class="space-y-6">
    <div v-if="pending" class="animate-pulse space-y-6">
      <div class="h-8 w-64 bg-bg-secondary rounded"></div>
      <div class="space-y-4">
        <div
          v-for="i in 3"
          :key="i"
          class="h-32 bg-bg-secondary rounded border border-border"
        ></div>
      </div>
    </div>

    <div v-else-if="topic" class="space-y-6">
      <MemberHeading icon="ph:chat-text-duotone" :title="topic.title">
        <template #before>
          <div
            class="flex items-center gap-2 text-text-muted text-xs mb-2"
          >
            <NuxtLink to="/forum" class="hover:text-white transition-colors"
              >{{ t('forum.title') }}</NuxtLink
            >
            <Icon name="ph:caret-right" class="rtl:-scale-x-100" />
            <NuxtLink
              :to="`/forum/category/${topic.category.id}`"
              class="hover:text-white transition-colors"
              >{{ topic.category.name }}</NuxtLink
            >
            <Icon name="ph:caret-right" class="rtl:-scale-x-100" />
            <span>{{ t('forum.topic.breadcrumb') }}</span>
          </div>
        </template>
        <template #title>
            <Icon
              v-if="topic.isPinned"
              name="ph:push-pin-fill"
              class="text-white text-xl"
            />
            <Icon
              v-if="topic.isLocked"
              name="ph:lock-fill"
              class="text-text-muted text-xl"
            />

            <button
              v-if="canEditTopic"
              type="button"
              class="tap [@media(pointer:coarse)]:-mx-2 align-middle p-1 rounded text-text-muted hover:text-text-primary"
              :title="t('forum.topic.editTopic')"
              :aria-label="t('forum.topic.editTopic')"
              @click="startTopicEdit"
            >
              <Icon name="ph:pencil-simple" class="block text-lg" />
            </button>
        </template>
        <div v-if="user?.isAdmin || user?.isModerator" class="flex flex-wrap gap-2">
          <button
            @click="handleTogglePin"
            class="btn btn-secondary text-xs"
          >
            <Icon
              :name="topic.isPinned ? 'ph:push-pin-slash' : 'ph:push-pin'"
            />
            {{ topic.isPinned ? t('forum.topic.unpin') : t('forum.topic.pin') }}
          </button>
          <button
            @click="handleToggleLock"
            class="btn btn-secondary text-xs"
          >
            <Icon :name="topic.isLocked ? 'ph:lock-open' : 'ph:lock'" />
            {{ topic.isLocked ? t('forum.topic.unlock') : t('forum.topic.lock') }}
          </button>
          <button
            @click="handleDeleteTopic"
            class="btn btn-ghost text-danger text-xs"
          >
            <Icon name="ph:trash" />
            {{ t('common.delete') }}
          </button>
        </div>
      </MemberHeading>
          <form v-if="editingTopic" class="mt-3 flex flex-wrap items-center gap-2" @submit.prevent="saveTopicEdit">
            <input
              v-model="topicDraft.title"
              type="text"
              maxlength="200"
              required
              class="input text-sm flex-1 min-w-64"
              :aria-label="t('forum.topic.topicTitle')"
            />
            <select
              v-if="canMove"
              v-model="topicDraft.categoryId"
              class="input text-sm w-auto"
              :aria-label="t('forum.topic.moveTo')"
            >
              <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
            <button type="button" class="btn btn-ghost text-xs" @click="editingTopic = false">{{ t('common.cancel') }}</button>
            <button type="submit" class="btn btn-primary text-xs" :disabled="!topicDraft.title.trim()">{{ t('common.save') }}</button>
          </form>

      <div class="space-y-4">
        <div
          v-for="post in topic.posts"
          :key="post.id"
          :id="`post-${post.id}`"
          class="post card"
        >
          <aside class="author">
            <NuxtLink :to="`/users/${post.author.id}`" class="flex items-center gap-4 min-w-0">
              <MemberPortrait :ring="post.author.outfit?.avatar_frame" :name="post.author.username" :url="post.author.avatarUrl" :icon="post.author.icon" :image="post.author.image" />
              <div class="min-w-0">
                <strong class="block hover:underline"><MemberName :value="post.author.outfit?.name_color">{{ post.author.username }}</MemberName></strong>
                <span v-if="post.author.title" class="text-sm text-[var(--tone)]">{{ trophyName(post.author.title) }}</span>
                <span v-if="post.author.isAdmin" class="member-chip">{{ t('common.admin') }}</span>
                <span v-else-if="post.author.isModerator" class="member-chip">{{ t('forum.topic.modBadge') }}</span>
              </div>
            </NuxtLink>
            <dl v-if="post.author.stats">
              <div v-if="post.author.stats.uploaded !== undefined"><dt>{{ t('common.uploaded') }}</dt><dd class="text-seed">{{ formatSize(post.author.stats.uploaded) }}</dd></div>
              <div v-if="post.author.stats.downloaded !== undefined"><dt>{{ t('common.downloaded') }}</dt><dd class="text-leech">{{ formatSize(post.author.stats.downloaded) }}</dd></div>
              <div v-if="post.author.stats.ratio !== undefined"><dt>{{ t('common.ratio') }}</dt><dd>{{ post.author.stats.ratio?.toFixed(2) ?? '∞' }}</dd></div>
              <div v-if="post.author.stats.topicCount !== undefined"><dt>{{ t('forum.topics') }}</dt><dd>{{ post.author.stats.topicCount }}</dd></div>
              <div v-if="post.author.stats.postCount !== undefined"><dt>{{ t('forum.posts') }}</dt><dd>{{ post.author.stats.postCount }}</dd></div>
              <div v-if="post.author.stats.createdAt" class="joined"><dt>{{ t('users.profile.memberSince') }}</dt><dd>{{ new Date(post.author.stats.createdAt).toLocaleDateString(locale, { month: 'short', year: 'numeric' }) }}</dd></div>
            </dl>
          </aside>

          <!-- Post Content -->
          <div class="min-w-0 p-4 sm:p-6 flex flex-col">
            <div
              class="text-xs text-text-secondary mb-4 pb-3 border-b border-border flex gap-1 items-center flex-wrap"
            >
              <span v-if="post.author.id === topic.authorId" class="member-chip me-2">{{ t('forum.author') }}</span>
              <span class="me-auto">
                {{ t('forum.topic.postedOn', { date: formatDate(post.createdAt) }) }}
                <span v-if="post.updatedAt !== post.createdAt">· {{ t('forum.topic.edited') }}</span>
              </span>
              <button
                v-if="canReply"
                type="button"
                class="member-action"
                :title="t('replies.replyTo', { name: post.author.username })"
                :aria-label="t('replies.replyTo', { name: post.author.username })"
                @click="startReply(post)"
              >
                <Icon name="ph:arrow-bend-up-left" class="text-lg rtl:-scale-x-100" />
              </button>
              <button
                v-if="canEditPost(post)"
                @click="startPostEdit(post)"
                class="member-action"
                :title="t('forum.topic.editPost')"
                :aria-label="t('forum.topic.editPost')"
              >
                <Icon name="ph:pencil-simple" class="text-lg" />
              </button>
              <button
                v-if="user?.isAdmin || user?.isModerator"
                @click="handleDeletePost(post.id)"
                class="member-action danger"
                :title="t('forum.topic.deletePost')"
              >
                <Icon name="ph:trash" class="text-lg" />
              </button>
            </div>
            <ReplyQuote v-if="post.quote" :quote="post.quote" class="mb-3 self-start" :to="{ query: { ...route.query, page: post.quote.page }, hash: `#post-${post.quote.id}` }"
              @click="jump(`post-${post.quote.id}`)" />
            <form v-if="editingPost === post.id" class="space-y-2 flex-1" @submit.prevent="savePostEdit(post.id)">
              <DescriptionEditor
                v-model="postDraft"
                :label="t('forum.topic.editPost')"
                :placeholder="t('forum.topic.replyPlaceholder')"
                :rows="10"
                forum-preview
              />
              <div class="flex justify-end gap-2">
                <button type="button" class="btn btn-ghost text-xs" @click="editingPost = null">{{ t('common.cancel') }}</button>
                <button type="submit" class="btn btn-primary text-xs" :disabled="!postDraft.trim()">{{ t('common.save') }}</button>
              </div>
            </form>
            <ClientOnly v-else>
              <div
                class="forum-prose flex-1"
                v-html="renderForumDescription(post.content, forumDescriptionPolicy)"
              />
              <template #fallback>
                <div class="forum-prose whitespace-pre-wrap flex-1">{{ post.content }}</div>
              </template>
            </ClientOnly>
          </div>
        </div>
      </div>

      <ListPagination v-model:page="page" :pages="topic?.pagination.pages ?? 0" anchor="main" />

      <!-- Reply Section -->
      <div
        v-if="canReply"
        class="card"
      >
        <div class="card-header"><h2><Icon name="ph:arrow-bend-up-left" />{{ t('forum.topic.replyTitle') }}</h2></div>
        <div
          class="card-body space-y-3"
        >
          <ReplyingTo :name="replyingTo?.name" @cancel="replyingTo = null" />
          <DescriptionEditor
            ref="replyField"
            v-model="replyContent"
            :label="t('forum.topic.replyTitle')"
            :placeholder="t('forum.topic.replyPlaceholder')"
            :rows="7"
            forum-preview
          />
          <div class="flex justify-end">
            <button
              @click="handlePostReply"
              :disabled="!replyContent.trim() || posting"
              class="btn btn-primary"
            >
              <Icon name="ph:paper-plane-tilt" />{{ posting ? t('forum.topic.posting') : t('forum.topic.postReply') }}
            </button>
          </div>
        </div>
      </div>
      <div
        v-else
        class="mt-8 p-6 bg-bg-tertiary/30 border border-border border-dashed rounded-lg text-center text-text-muted italic"
      >
        {{ t('forum.topic.locked') }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">

import { canEditContent, canMoveTopic } from '~~/shared/utils/contentRights';
import { lastPage } from '~~/shared/utils/forum';

const { t, locale } = useI18n();
const trophyName = useTrophyName();
const notifications = useNotificationStore();
const route = useRoute();
const { user } = useUserSession();
const forumDescriptionPolicy = useForumDescriptionPolicy();

// Posts come by pages (?page=N opens a given one)
const { page, clampPage } = useListPage();
const {
  data: topic,
  pending,
  refresh,
} = await useFetch(`/api/forum/topics/${route.params.id}`, {
  query: { page },
});

clampPage(() => topic.value?.pagination.pages);
useHead({ title: () => topic.value?.title || t('forum.title') });

const jump = useReplyJump(() => topic.value);
const canReply = computed(() => Boolean(topic.value && (!topic.value.isLocked || user.value?.isAdmin || user.value?.isModerator)));
const replyContent = ref('');
const replyField = ref<{ focus: () => void } | null>(null);
const replyingTo = ref<{ id: string; name: string } | null>(null);

function startReply(post: { id: string; author: { username: string } }) {
  replyingTo.value = { id: post.id, name: post.author.username };
  replyField.value?.focus();
}
const posting = ref(false);

async function handlePostReply() {
  if (!topic.value || !replyContent.value.trim()) return;

  posting.value = true;
  const reply = replyingTo.value;
  try {
    await $fetch('/api/forum/posts', {
      method: 'POST',
      body: {
        topicId: topic.value.id,
        content: replyContent.value,
        replyTo: reply?.id,
      },
    });
    notifyTrophyProgress();
    replyContent.value = '';
    // Unless another message was picked meanwhile
    if (replyingTo.value === reply) replyingTo.value = null;
    // Show the reply: it is on the last page, which may be a new one
    const { total, limit } = topic.value.pagination;
    const last = lastPage(total, limit, 1);
    if (last !== page.value) page.value = last;
    else await refresh();
  } catch (e) {
    notifications.error(t('shoutbox.error'), (e as { data?: { message?: string } }).data?.message);
  } finally {
    posting.value = false;
  }
}

// Editing (authors while unlocked, staff always; moving is staff only)
const canEditTopic = computed(() => !!topic.value && canEditContent(user.value, topic.value, { locked: topic.value.isLocked }));
const canMove = computed(() => canMoveTopic(user.value));
const canEditPost = (post: { authorId: string }) =>
  canEditContent(user.value, post, { locked: topic.value?.isLocked });

const { data: categories } = await useFetch<{ id: string; name: string }[]>('/api/forum/categories', {
  default: () => [],
  immediate: canMove.value,
});

// Each opening of an editor is a session: a slow save only closes the
// editor it was sent from, never one reopened meanwhile
let editSession = 0;

const editingTopic = ref(false);
const topicDraft = reactive({ title: '', categoryId: '' });

function startTopicEdit() {
  if (!topic.value) return;
  editSession++;
  topicDraft.title = topic.value.title;
  topicDraft.categoryId = topic.value.categoryId;
  editingTopic.value = !editingTopic.value;
}

async function saveTopicEdit() {
  if (!topic.value) return;
  const session = editSession;
  try {
    await $fetch(`/api/forum/topics/${topic.value.id}`, {
      method: 'PATCH',
      body: {
        title: topicDraft.title.trim(),
        ...(canMove.value && topicDraft.categoryId !== topic.value.categoryId && { categoryId: topicDraft.categoryId }),
      },
    });
    if (session === editSession) editingTopic.value = false;
    await refresh();
  } catch (e) {
    notifications.error(t('forum.topic.editFailed'), (e as { data?: { message?: string } }).data?.message);
  }
}

const editingPost = ref<string | null>(null);
const postDraft = ref('');

function startPostEdit(post: { id: string; content: string }) {
  editSession++;
  editingPost.value = post.id;
  postDraft.value = post.content;
}

async function savePostEdit(id: string) {
  const session = editSession;
  try {
    await $fetch(`/api/forum/posts/${id}`, { method: 'PATCH', body: { content: postDraft.value } });
    if (session === editSession) editingPost.value = null;
    await refresh();
  } catch (e) {
    notifications.error(t('forum.topic.editFailed'), (e as { data?: { message?: string } }).data?.message);
  }
}

async function handleTogglePin() {
  if (!topic.value) return;
  try {
    await $fetch(`/api/forum/topics/${topic.value.id}/pin`, {
      method: 'PUT',
      body: { isPinned: !topic.value.isPinned },
    });
    await refresh();
  } catch (e) {
    console.error(e);
  }
}

async function handleToggleLock() {
  if (!topic.value) return;
  try {
    await $fetch(`/api/forum/topics/${topic.value.id}/lock`, {
      method: 'PUT',
      body: { isLocked: !topic.value.isLocked },
    });
    await refresh();
  } catch (e) {
    console.error(e);
  }
}

async function handleDeleteTopic() {
  if (!topic.value || !await requestConfirmation(t('forum.confirmDeleteTopic')))
    return;
  try {
    await $fetch(`/api/forum/topics/${topic.value.id}`, {
      method: 'DELETE',
    });
    navigateTo(`/forum/category/${topic.value.categoryId}`);
  } catch (e) {
    console.error(e);
  }
}

async function handleDeletePost(postId: string) {
  if (!await requestConfirmation(t('forum.topic.confirmDeletePost'))) return;
  try {
    const res = await $fetch<{ message: string }>(
      `/api/forum/posts/${postId}`,
      {
        method: 'DELETE',
      }
    );
    if (res.message.includes('Topic deleted')) {
      navigateTo(`/forum/category/${topic.value?.categoryId}`);
    } else {
      await refresh();
    }
  } catch (e) {
    console.error(e);
  }
}

function formatDate(date: string) {
  return new Date(date).toLocaleString(locale.value, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
</script>

<style scoped>
.post { display:grid; grid-template-columns:265px minmax(0,1fr); overflow:hidden; overflow-wrap:anywhere; scroll-margin-top:76px }
.post:target { border-color:var(--tone) }
.author { padding:18px 22px; background:linear-gradient(130deg,var(--wash),transparent); border-inline-end:1px solid rgb(var(--line)) }
dl { display:grid; grid-template-columns:1fr 1fr; gap:9px 16px; margin-top:17px }
dt { color:rgb(var(--ink-2)); font-size:12px }
dd { font-size:13px; font-weight:600; font-variant-numeric:tabular-nums }
.joined { grid-column:1/-1; display:flex; flex-wrap:wrap; gap:6px; border-top:1px solid rgb(var(--line)); padding-top:10px }
.joined dd { font-weight:400; font-size:12px }
@media(max-width:850px) {
  .post { grid-template-columns:minmax(0,1fr) }
  .author { border:none; padding:16px 16px 0 }
  dl { display:flex; flex-wrap:wrap; margin-top:10px; gap:8px 14px }
  .joined { border:none; padding:0; align-self:center }
}
</style>
