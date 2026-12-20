<template>
  <div class="max-w-4xl mx-auto space-y-6">
    <div
      class="flex items-center gap-2 text-text-muted text-xs"
    >
      <NuxtLink to="/forum" class="hover:text-white transition-colors"
        >{{ t('forum.title') }}</NuxtLink
      >
      <Icon name="ph:caret-right" />
      <span>{{ t('forum.newTopic.breadcrumb') }}</span>
    </div>

    <MemberHeading icon="ph:note-pencil-duotone" :title="t('forum.newTopic.title')" />

    <div class="card card-body space-y-5">
      <div class="space-y-2">
        <label for="categoryId"
          class="block text-xs text-text-muted font-bold"
          >{{ t('common.category') }}</label
        >
        <select
          id="categoryId" v-model="form.categoryId"
          class="input w-full"
        >
          <option value="" disabled>{{ t('forum.newTopic.selectCategory') }}</option>
          <option v-for="cat in categories" :key="cat.id" :value="cat.id">
            {{ cat.name }}
          </option>
        </select>
      </div>

      <div class="space-y-2">
        <label for="title"
          class="block text-xs text-text-muted font-bold"
          >{{ t('forum.newTopic.topicTitle') }}</label
        >
        <input
          id="title" v-model="form.title"
          type="text"
          class="input w-full"
          :placeholder="t('forum.newTopic.titlePlaceholder')"
        />
      </div>

      <div class="space-y-2">
        <label for="content"
          class="block text-xs text-text-muted font-bold"
          >{{ t('forum.newTopic.content') }}</label
        >
        <textarea
          id="content" v-model="form.content"
          class="input w-full h-60 resize-y" maxlength="50000"
          :placeholder="t('forum.newTopic.contentPlaceholder')"
        ></textarea>
      </div>

      <div class="flex justify-end gap-4 pt-4">
        <button
          @click="router.back()"
          class="btn btn-secondary"
        >
          {{ t('common.cancel') }}
        </button>
        <button
          @click="handleSubmit"
          :disabled="!isFormValid || submitting"
          class="btn btn-primary"
        >
          {{ submitting ? t('common.creating') : t('forum.newTopic.submit') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
const { t } = useI18n();
const router = useRouter();
const route = useRoute();
const { data: categories } = await useFetch('/api/forum/categories');

const form = ref({
  categoryId: (route.query.categoryId as string) || '',
  title: '',
  content: '',
});

const submitting = ref(false);

const isFormValid = computed(() => {
  return (
    form.value.categoryId &&
    form.value.title.trim() &&
    form.value.content.trim()
  );
});

async function handleSubmit() {
  if (!isFormValid.value) return;

  submitting.value = true;
  try {
    const topic = await $fetch('/api/forum/topics', {
      method: 'POST',
      body: form.value,
    });
    notifyTrophyProgress();
    router.push(`/forum/topic/${topic?.id}`);
  } catch (e) {
    console.error(e);
  } finally {
    submitting.value = false;
  }
}
</script>
