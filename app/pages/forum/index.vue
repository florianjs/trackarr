<template>
  <div class="space-y-6">
    <MemberHeading icon="ph:chats-duotone" :title="t('forum.title')" :subtitle="t('forum.index.subtitle')">
      <button v-if="user?.isAdmin" class="btn btn-secondary" @click="showCreateCategory = true">
        <Icon name="ph:plus" />{{ t('forum.index.newCategory') }}
      </button>
      <NuxtLink v-if="categories?.length" to="/forum/new-topic" class="btn btn-primary">
        <Icon name="ph:note-pencil" />{{ t('forum.category.newTopic') }}
      </NuxtLink>
    </MemberHeading>

    <div class="boards">
      <section class="card min-w-0">
        <div class="card-header">
          <h2><Icon name="ph:folders-duotone" />{{ t('forum.sections') }}</h2>
          <span class="member-chip num">{{ categories?.length ?? 0 }}</span>
        </div>
        <div v-if="pending" class="h-24 animate-pulse bg-bg-secondary" />
        <p v-else-if="!categories?.length" class="card-body text-sm text-text-secondary">{{ t('forum.index.noTopics') }}</p>
        <div v-for="category in categories" :key="category.id" class="member-row flex items-start gap-2 border-b border-border last:border-0">
          <NuxtLink :to="`/forum/category/${category.id}`" class="flex-1 min-w-0">
            <h3 class="font-semibold text-lg flex items-center gap-2">{{ category.name }}<Icon name="ph:caret-right" class="text-sm rtl:-scale-x-100 shrink-0" /></h3>
            <p v-if="category.description" class="text-sm text-text-secondary my-1">{{ category.description }}</p>
            <span class="member-chip mt-2"><Icon name="ph:chat-circle-text" />{{ t('forum.topics') }} · {{ category.topicCount }}</span>
          </NuxtLink>
          <div v-if="user?.isAdmin" class="flex gap-1 shrink-0">
          <button
            type="button"
            class="tap p-1.5 rounded btn-ghost"
            :title="t('forum.index.editCategory')"
            :aria-label="t('forum.index.editCategory')"
            @click="openEditModal(category)"
          >
            <Icon name="ph:pencil-simple" class="block text-sm" />
          </button>
          <button
            type="button"
            class="tap p-1.5 rounded text-text-muted hover:text-danger hover:bg-danger/10"
            :title="t('forum.index.deleteCategory')"
            :aria-label="t('forum.index.deleteCategory')"
            @click="confirmDelete(category)"
          >
            <Icon name="ph:trash" class="block text-sm" />
          </button>
        </div>
        </div>
      </section>

      <section class="card min-w-0" id="discussions">
        <div class="card-header">
          <h2><Icon name="ph:clock-counter-clockwise-duotone" />{{ t('forum.index.lastActivity') }}</h2>
          <form class="flex items-center gap-2 sm:w-auto w-full" @submit.prevent="findTopics">
            <input v-model="draft" class="input w-full" type="search" maxlength="200" :placeholder="t('forum.searchTopics')" :aria-label="t('forum.searchTopics')" @input="!draft && findTopics()" />
            <button type="submit" class="btn btn-secondary" :aria-label="t('common.search')"><Icon name="ph:magnifying-glass" /></button>
          </form>
        </div>
        <button v-if="error" class="btn btn-secondary m-4" @click="reload()">{{ t('common.refresh') }}</button>
        <p v-else-if="!latest?.topics.length" class="card-body text-sm text-text-secondary">{{ queryText ? t('forum.noResults') : t('forum.index.noTopics') }}</p>
        <NuxtLink v-for="topic in latest?.topics" :key="topic.id" :to="`/forum/topic/${topic.id}`"
          class="member-row flex gap-3 items-center border-b border-border last:border-0">
          <UserAvatar :url="topic.author.avatarUrl" :name="topic.author.username" size="lg" />
          <div class="flex-1 min-w-0">
            <h3 class="font-semibold"><Icon v-if="topic.isPinned" name="ph:push-pin-fill" /> <Icon v-if="topic.isLocked" name="ph:lock-fill" /> {{ topic.title }}</h3>
            <div class="flex flex-wrap items-center gap-2 mt-1 text-xs text-text-secondary">
              <span>{{ topic.author.username }}</span><span class="member-chip">{{ topic.category.name }}</span>
              <time class="sm:ms-auto" :datetime="topic.updatedAt" :title="formatDate(topic.updatedAt)">{{ formatAge(topic.updatedAt) }}</time>
            </div>
          </div>
          <Icon name="ph:caret-right" class="text-text-muted rtl:-scale-x-100 shrink-0" />
        </NuxtLink>
        <ListPagination v-model:page="page" :pages="latest?.pagination.pages ?? 0" anchor="discussions" />
      </section>
    </div>

    <!-- Create Category Modal -->
    <div
      v-if="showCreateCategory"
      class="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-scrim/80 backdrop-blur-sm"
    >
      <div
        class="bg-bg-secondary border border-border rounded-lg w-full max-w-md p-6 space-y-4"
      >
        <h3 class="text-lg font-bold">{{ t('forum.index.createTitle') }}</h3>
        <div class="space-y-4">
          <div>
            <label
              class="block text-xs text-text-muted mb-1.5 font-bold"
              >{{ t('common.name') }}</label
            >
            <input
              v-model="newCategory.name"
              type="text"
              class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white/40 transition-colors"
              :placeholder="t('forum.index.namePlaceholder')"
            />
          </div>
          <div>
            <label
              class="block text-xs text-text-muted mb-1.5 font-bold"
              >{{ t('common.description') }}</label
            >
            <textarea
              v-model="newCategory.description"
              class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white/40 transition-colors h-24 resize-none"
              :placeholder="t('forum.index.descriptionPlaceholder')"
            ></textarea>
          </div>
          <div>
            <label
              class="block text-xs text-text-muted mb-1.5 font-bold"
              >{{ t('forum.index.order') }}</label
            >
            <input
              v-model.number="newCategory.order"
              type="number"
              class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white/40 transition-colors"
            />
          </div>
        </div>
        <div class="flex gap-3 pt-2">
          <button
            @click="showCreateCategory = false"
            class="flex-1 px-4 py-2 bg-bg-tertiary text-white text-xs font-bold rounded hover:bg-white/5 transition-colors"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            @click="handleCreateCategory"
            :disabled="creating"
            class="flex-1 px-4 py-2 bg-white text-black text-xs font-bold rounded hover:bg-white/90 transition-colors disabled:opacity-50"
          >
            {{ creating ? t('common.creating') : t('common.create') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Edit Category Modal -->
    <div
      v-if="showEditCategory"
      class="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-scrim/80 backdrop-blur-sm"
    >
      <div
        class="bg-bg-secondary border border-border rounded-lg w-full max-w-md p-6 space-y-4"
      >
        <h3 class="text-lg font-bold">{{ t('forum.index.editTitle') }}</h3>
        <div class="space-y-4">
          <div>
            <label
              class="block text-xs text-text-muted mb-1.5 font-bold"
              >{{ t('common.name') }}</label
            >
            <input
              v-model="editCategory.name"
              type="text"
              class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white/40 transition-colors"
            />
          </div>
          <div>
            <label
              class="block text-xs text-text-muted mb-1.5 font-bold"
              >{{ t('common.description') }}</label
            >
            <textarea
              v-model="editCategory.description"
              class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white/40 transition-colors h-24 resize-none"
            ></textarea>
          </div>
          <div>
            <label
              class="block text-xs text-text-muted mb-1.5 font-bold"
              >{{ t('forum.index.order') }}</label
            >
            <input
              v-model.number="editCategory.order"
              type="number"
              class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-sm focus:outline-none focus:border-white/40 transition-colors"
            />
          </div>
        </div>
        <div class="flex gap-3 pt-2">
          <button
            @click="showEditCategory = false"
            class="flex-1 px-4 py-2 bg-bg-tertiary text-white text-xs font-bold rounded hover:bg-white/5 transition-colors"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            @click="handleUpdateCategory"
            :disabled="updating"
            class="flex-1 px-4 py-2 bg-white text-black text-xs font-bold rounded hover:bg-white/90 transition-colors disabled:opacity-50"
          >
            {{ updating ? t('common.saving') : t('common.save') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Delete Confirmation Modal -->
    <div
      v-if="showDeleteConfirm"
      class="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-scrim/80 backdrop-blur-sm"
    >
      <div
        class="bg-bg-secondary border border-border rounded-lg w-full max-w-md p-6 space-y-4"
      >
        <h3 class="text-lg font-bold text-red-400">{{ t('forum.index.deleteTitle') }}</h3>
        <i18n-t keypath="forum.index.deleteConfirm" tag="p" class="text-text-muted text-sm">
          <template #name>
            <strong class="text-white">{{ categoryToDelete?.name }}</strong>
          </template>
        </i18n-t>
        <div class="flex gap-3 pt-2">
          <button
            @click="showDeleteConfirm = false"
            class="flex-1 px-4 py-2 bg-bg-tertiary text-white text-xs font-bold rounded hover:bg-white/5 transition-colors"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            @click="handleDeleteCategory"
            :disabled="deleting"
            class="flex-1 px-4 py-2 bg-red-500 text-white text-xs font-bold rounded hover:bg-red-600 transition-colors disabled:opacity-50"
          >
            {{ deleting ? t('common.deleting') : t('common.delete') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
interface ForumCategory {
  id: string;
  name: string;
  description: string | null;
  order: number;
  topicCount: number;
}

const { t } = useI18n();
useHead({ title: () => t('forum.title') });
const { user } = useUserSession();
const {
  data: categories,
  pending,
  refresh,
} = await useFetch<ForumCategory[]>('/api/forum/categories');

const route = useRoute();
const router = useRouter();
const { page, clampPage } = useListPage();
const queryText = computed(() => String(route.query.q || '').slice(0, 200));
const draft = ref(queryText.value);
watch(queryText, value => { draft.value = value; });
function findTopics() {
  router.push({ query: { q: draft.value.trim() || undefined } });
}
const { data: latest, refresh: reload, error } = await useFetch('/api/forum/topics', {
  query: { search: queryText, page, limit: 12 },
});
clampPage(() => latest.value?.pagination.pages);

// Create
const showCreateCategory = ref(false);
const creating = ref(false);
const newCategory = ref({
  name: '',
  description: '',
  order: 0,
});

async function handleCreateCategory() {
  if (!newCategory.value.name) return;

  creating.value = true;
  try {
    await $fetch('/api/forum/categories', {
      method: 'POST',
      body: newCategory.value,
    });
    showCreateCategory.value = false;
    newCategory.value = { name: '', description: '', order: 0 };
    await Promise.all([refresh(), reload()]);
  } catch (e) {
    console.error(e);
  } finally {
    creating.value = false;
  }
}

// Edit
const showEditCategory = ref(false);
const updating = ref(false);
const editCategory = ref({
  id: '',
  name: '',
  description: '',
  order: 0,
});

function openEditModal(category: ForumCategory) {
  editCategory.value = {
    id: category.id,
    name: category.name,
    description: category.description || '',
    order: category.order,
  };
  showEditCategory.value = true;
}

async function handleUpdateCategory() {
  if (!editCategory.value.name) return;

  updating.value = true;
  try {
    await $fetch(`/api/forum/categories/${editCategory.value.id}` as '/api/forum/categories/:id', {
      method: 'PUT',
      body: {
        name: editCategory.value.name,
        description: editCategory.value.description,
        order: editCategory.value.order,
      },
    } as any);
    showEditCategory.value = false;
    await Promise.all([refresh(), reload()]);
  } catch (e) {
    console.error(e);
  } finally {
    updating.value = false;
  }
}

// Delete
const showDeleteConfirm = ref(false);
const deleting = ref(false);
const categoryToDelete = ref<ForumCategory | null>(null);

function confirmDelete(category: ForumCategory) {
  categoryToDelete.value = category;
  showDeleteConfirm.value = true;
}

async function handleDeleteCategory() {
  if (!categoryToDelete.value) return;

  deleting.value = true;
  try {
    await $fetch(`/api/forum/categories/${categoryToDelete.value.id}` as '/api/forum/categories/:id', {
      method: 'DELETE',
    } as any);
    showDeleteConfirm.value = false;
    categoryToDelete.value = null;
    await Promise.all([refresh(), reload()]);
  } catch (e) {
    console.error(e);
  } finally {
    deleting.value = false;
  }
}

</script>

<style scoped>
.boards { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,2fr); gap:22px; align-items:start }
#discussions { scroll-margin-top:76px }
@media(max-width:1160px) { .boards { grid-template-columns:1fr } }
</style>
