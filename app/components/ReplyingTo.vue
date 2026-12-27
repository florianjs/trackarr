<template>
  <p v-if="name" class="flex items-center gap-2 text-xs text-text-secondary">
    <Icon name="ph:arrow-bend-up-left" class="shrink-0 rtl:-scale-x-100" aria-hidden="true" />
    <span class="min-w-0 truncate">{{ t('replies.replyingTo', { name }) }}</span>
    <button type="button" class="tap p-1 rounded btn-ghost shrink-0" :title="t('replies.cancel')" :aria-label="t('replies.cancel')" @click="emit('cancel')">
      <Icon name="ph:x" class="block" />
    </button>
  </p>
</template>

<script setup lang="ts">
defineProps<{ name?: string }>();
const emit = defineEmits<{ cancel: [] }>();
const { t } = useI18n();
</script>
