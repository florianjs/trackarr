<template>
  <Teleport to="body">
    <div
      v-if="isOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-scrim/60 p-4"
      @click.self="close"
      @keydown.esc="close"
    >
      <form class="card w-full max-w-sm shadow-2xl" role="dialog" aria-modal="true" :aria-label="t('torrents.transfer.title')" @submit.prevent="submit">
        <div class="card-body space-y-3">
          <h2 class="text-base font-semibold">{{ t('torrents.transfer.title') }}</h2>
          <p class="text-sm text-text-secondary">{{ t('torrents.transfer.text') }}</p>
          <p class="num text-xs text-text-muted truncate">{{ name }}</p>
          <div>
            <label for="transfer-owner" class="mb-1 block text-sm">{{ t('torrents.transfer.newOwner') }}</label>
            <input id="transfer-owner" ref="field" v-model="owner" class="input w-full" maxlength="100" autocomplete="off" list="transfer-members" dir="ltr" required />
            <datalist id="transfer-members"><option v-for="member in members" :key="member" :value="member" /></datalist>
          </div>
          <p v-if="failure" class="text-sm text-danger" role="alert">{{ failure }}</p>
          <div class="flex justify-end gap-2 pt-1">
            <button type="button" class="btn btn-secondary" :disabled="busy" @click="close">{{ t('common.cancel') }}</button>
            <button type="submit" class="btn btn-primary" :disabled="busy || !owner.trim()">
              <Icon v-if="busy" name="ph:circle-notch" class="animate-spin" aria-hidden="true" />{{ t('torrents.transfer.submit') }}
            </button>
          </div>
        </div>
      </form>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { watchDebounced } from '@vueuse/core';

const props = defineProps<{ isOpen: boolean; hash: string; name: string }>();
const emit = defineEmits<{ close: []; saved: [] }>();
const { t } = useI18n();
const notifications = useNotificationStore();
const field = ref<HTMLInputElement | null>(null);
const owner = ref('');
const members = ref<string[]>([]);
const busy = ref(false);
const failure = ref('');

watch(() => props.isOpen, async (open) => {
  if (!open) return;
  owner.value = failure.value = '';
  members.value = [];
  await nextTick();
  field.value?.focus();
});

watchDebounced(owner, async (typed) => {
  const search = typed.trim().replace(/^@/, '');
  if (!search || members.value.includes(search)) return;
  const found = await $fetch<{ username: string; isBanned: boolean }[]>('/api/admin/users', { query: { search } }).catch(() => []);
  if (owner.value === typed) members.value = found.filter((member) => !member.isBanned).map((member) => member.username);
}, { debounce: 250 });

function close() {
  if (!busy.value) emit('close');
}

async function submit() {
  if (busy.value) return;
  busy.value = true;
  failure.value = '';
  try {
    const { uploader } = await $fetch<{ uploader: { username: string } }>(`/api/admin/torrents/${props.hash}/owner`, {
      method: 'PUT', body: { user: owner.value },
    });
    notifications.success(t('torrents.transfer.done', { user: uploader.username }));
    emit('saved');
    emit('close');
  } catch (error) {
    failure.value = (error as { data?: { message?: string } }).data?.message || t('torrents.transfer.failed');
  } finally {
    busy.value = false;
  }
}
</script>
