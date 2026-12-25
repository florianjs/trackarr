<template>
  <div class="space-y-6">
    <div v-if="pending" class="animate-pulse space-y-6">
      <div class="h-8 w-48 bg-bg-secondary rounded"></div>
      <div class="space-y-4">
        <div
          v-for="i in 5"
          :key="i"
          class="h-16 bg-bg-secondary rounded border border-border"
        ></div>
      </div>
    </div>

    <div v-else-if="category" class="space-y-6">
      <MemberHeading icon="ph:chats-duotone" :title="category.name" :subtitle="category.description">
        <template #before><NuxtLink to="/forum" class="text-sm text-text-secondary hover:underline">{{ t('forum.title') }} ›</NuxtLink></template>
        <NuxtLink :to="`/forum/new-topic?categoryId=${category.id}`" class="btn btn-primary">
          <Icon name="ph:note-pencil" />{{ t('forum.category.newTopic') }}
        </NuxtLink>
      </MemberHeading>
      <section class="card">
        <div class="card-header">
          <h2><Icon name="ph:chat-text-duotone" />{{ t('forum.topics') }} <span class="member-chip">{{ category.pagination.total }}</span></h2>
          <span class="hidden sm:block text-xs text-text-secondary">{{ t('forum.category.lastPost') }}</span>
        </div>
        <p v-if="!category.topics.length" class="card-body text-text-secondary">{{ t('forum.category.empty') }}</p>
        <div v-for="topic in category.topics" :key="topic.id" class="member-row flex items-center gap-3 border-b border-border last:border-0">
          <UserAvatar :name="topic.author.username" :url="topic.author.avatarUrl" size="lg" />
          <div class="flex-1 min-w-0">
            <NuxtLink :to="`/forum/topic/${topic.id}`" class="font-semibold">
              <Icon v-if="topic.isPinned" name="ph:push-pin-fill" />
              <Icon v-if="topic.isLocked" name="ph:lock-fill" />
              {{ topic.title }}
            </NuxtLink>
            <p class="text-sm text-text-secondary mt-1">
              <NuxtLink :to="`/users/${topic.author.id}`">{{ topic.author.username }}</NuxtLink> · {{ formatDate(topic.createdAt) }}
            </p>
            <span class="member-chip sm:hidden mt-2">{{ topic.replyCount }} {{ t('forum.category.replies') }}</span>
          </div>
          <span class="member-chip hidden sm:inline-flex">{{ topic.replyCount }} {{ t('forum.category.replies') }}</span>
          <NuxtLink v-if="topic.lastPost" class="hidden sm:block w-1/4 truncate text-sm text-end text-text-secondary"
            :to="`/forum/topic/${topic.id}?page=${lastPage(topic.replyCount + 1, FORUM_PAGE_SIZE)}#post-${topic.lastPost.id}`">
            {{ formatAge(topic.lastPost.createdAt) }}
            <span class="block truncate text-xs mt-1">{{ topic.lastPost.excerpt }}</span>
          </NuxtLink>
          <button v-if="user?.isAdmin || user?.isModerator" class="member-action danger" :aria-label="t('forum.category.deleteTopic')" @click="handleDeleteTopic(topic.id)">
            <Icon name="ph:trash" />
          </button>
        </div>
      </section>

      <ListPagination v-model:page="page" :pages="category?.pagination.pages ?? 0" anchor="main" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { lastPage, FORUM_PAGE_SIZE } from '~~/shared/utils/forum';
const { t, locale } = useI18n();
const route = useRoute();
const { user } = useUserSession();

// Topics come by pages (?page=N opens a given one)
const { page, clampPage } = useListPage();
const {
  data: category,
  pending,
  refresh,
} = await useFetch(`/api/forum/categories/${route.params.id}`, {
  query: { page },
});

clampPage(() => category.value?.pagination.pages);
useHead({ title: () => category.value?.name || t('forum.title') });

async function handleDeleteTopic(topicId: string) {
  if (!await requestConfirmation(t('forum.confirmDeleteTopic'))) return;
  try {
    await $fetch(`/api/forum/topics/${topicId}`, {
      method: 'DELETE',
    });
    await refresh();
  } catch (e) {
    console.error(e);
  }
}

function formatDate(date: string) {
  return new Date(date).toLocaleDateString(locale.value, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
</script>
