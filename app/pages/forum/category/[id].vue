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
      <div class="flex justify-between items-end">
        <div>
          <div
            class="flex items-center gap-2 text-text-muted text-xs mb-2"
          >
            <NuxtLink to="/forum" class="hover:text-white transition-colors"
              >{{ t('forum.title') }}</NuxtLink
            >
            <Icon name="ph:caret-right" class="rtl:-scale-x-100" />
            <span>{{ t('common.category') }}</span>
          </div>
          <h1 class="text-2xl font-bold tracking-tight">{{ category.name }}</h1>
          <p class="text-text-muted text-sm">{{ category.description }}</p>
        </div>
        <div>
          <NuxtLink
            :to="`/forum/new-topic?categoryId=${category.id}`"
            class="px-4 py-2 bg-white text-black text-xs font-bold rounded hover:bg-white/90 transition-colors flex items-center gap-2"
          >
            <Icon name="ph:plus-bold" />
            {{ t('forum.category.newTopic') }}
          </NuxtLink>
        </div>
      </div>

      <div
        class="bg-bg-secondary border border-border rounded-lg overflow-hidden"
      >
        <div
          class="grid grid-cols-12 px-6 py-3 border-b border-border bg-bg-tertiary/50 text-xs font-bold text-text-muted"
        >
          <div class="col-span-7">{{ t('forum.category.topic') }}</div>
          <div class="col-span-2 text-center">{{ t('forum.category.replies') }}</div>
          <div class="col-span-3 text-end">{{ t('forum.category.lastPost') }}</div>
        </div>

        <div
          v-if="category.topics.length === 0"
          class="p-12 text-center text-text-muted italic"
        >
          {{ t('forum.category.empty') }}
        </div>

        <div
          v-for="topic in category.topics"
          :key="topic.id"
          class="grid grid-cols-12 px-6 py-4 border-b border-border last:border-0 hover:bg-white/[0.02] transition-colors items-center group"
        >
          <div class="col-span-7 flex items-center gap-4">
            <div class="flex-shrink-0">
              <Icon
                v-if="topic.isPinned"
                name="ph:push-pin-fill"
                class="text-white text-lg"
              />
              <Icon
                v-else-if="topic.isLocked"
                name="ph:lock-fill"
                class="text-text-muted text-lg"
              />
              <Icon
                v-else
                name="ph:chat-centered-text"
                class="text-text-secondary text-lg"
              />
            </div>
            <div>
              <NuxtLink
                :to="`/forum/topic/${topic.id}`"
                class="font-bold hover:text-white transition-colors block"
              >
                {{ topic.title }}
              </NuxtLink>
              <div
                class="text-xs text-text-muted mt-0.5 flex items-center gap-2"
              >
                {{ t('forum.category.by') }}
                <span class="text-text-secondary">{{
                  topic.author.username
                }}</span>
                • {{ formatDate(topic.createdAt) }}
                <button
                  v-if="user?.isAdmin || user?.isModerator"
                  @click.stop.prevent="handleDeleteTopic(topic.id)"
                  class="text-red-500 hover:text-red-400 ms-2 opacity-0 group-hover:opacity-100 transition-opacity"
                  :title="t('forum.category.deleteTopic')"
                >
                  <Icon name="ph:trash" />
                </button>
              </div>
            </div>
          </div>
          <div class="col-span-2 text-center num text-sm">
            {{ topic.replyCount }}
          </div>
          <div class="col-span-3 text-end">
            <div v-if="topic.lastPost" class="text-xs" :title="topic.lastPost.excerpt">
              <div class="text-text-secondary">
                {{ formatDate(topic.updatedAt) }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Pagination -->
      <div
        v-if="category.pagination.pages > 1"
        class="flex justify-center gap-2"
      >
        <button
          class="btn btn-secondary text-xs"
          :disabled="page <= 1"
          @click="page--"
        >
          {{ t('common.previous') }}
        </button>
        <span class="flex items-center px-3 text-sm text-text-muted num">
          {{ t('common.pageOf', { page: category.pagination.page, pages: category.pagination.pages }) }}
        </span>
        <button
          class="btn btn-secondary text-xs"
          :disabled="page >= category.pagination.pages"
          @click="page++"
        >
          {{ t('common.next') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
const { t, locale } = useI18n();
const route = useRoute();
const { user } = useUserSession();

// Topics come by pages (?page=N opens a given one)
const page = ref(Math.max(1, Math.floor(Number(route.query.page)) || 1));
const {
  data: category,
  pending,
  refresh,
} = await useFetch(`/api/forum/categories/${route.params.id}`, {
  query: { page },
  watch: [page],
});

// The last page emptied (its topics were deleted): fall back to the new last one
watch(
  () => category.value?.pagination.pages,
  (pages) => {
    if (pages && page.value > pages) page.value = pages;
  },
  { immediate: true }
);

async function handleDeleteTopic(topicId: string) {
  if (!confirm(t('forum.confirmDeleteTopic'))) return;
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
