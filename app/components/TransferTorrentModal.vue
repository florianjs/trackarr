<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center bg-scrim/60 p-4"
      @click.self="close"
      @keydown.esc="close"
    >
      <form class="card w-full max-w-sm max-h-[90dvh] overflow-y-auto shadow-2xl" role="dialog" aria-modal="true" :aria-label="t('torrents.transfer.title')" @submit.prevent="submit">
        <div class="card-body space-y-3">
          <h2 class="text-base font-semibold">{{ t('torrents.transfer.title') }}</h2>
          <p class="text-sm text-text-secondary">{{ t(bulk ? 'torrents.transfer.bulkText' : 'torrents.transfer.text') }}</p>
          <p v-if="bulk" class="text-xs font-medium">{{ t('torrents.list.selected', { count: torrents.length }) }}</p>
          <ul class="num max-h-32 overflow-y-auto text-xs text-text-muted">
            <li v-for="row in torrents" :key="row.infoHash" class="break-words">{{ row.name }}</li>
          </ul>
          <div>
            <label for="transfer-owner" class="mb-1 block text-sm">{{ t('torrents.transfer.newOwner') }}</label>
            <input id="transfer-owner" ref="field" v-model="owner" class="input w-full" maxlength="100" autocomplete="off" list="transfer-members" dir="ltr" required />
            <datalist id="transfer-members"><option v-for="member in members" :key="member" :value="member" /></datalist>
          </div>
          <p v-if="failure" class="text-sm text-danger" role="alert">{{ failure }}</p>
          <div class="flex flex-wrap justify-end gap-2 pt-1">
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

const props = defineProps<{ torrents: { infoHash: string; name: string }[] }>();
const bulk = computed(() => props.torrents.length > 1);
const emit = defineEmits<{ close: []; saved: [] }>();
const { t } = useI18n();
const notifications = useNotificationStore();
const field = ref<HTMLInputElement | null>(null);
const owner = ref('');
const members = ref<string[]>([]);
const busy = ref(false);
const failure = ref('');

onMounted(() => field.value?.focus());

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
  if (busy.value || !props.torrents.length) return;
  busy.value = true;
  failure.value = '';
  try {
    const infoHashes = props.torrents.map(row => row.infoHash);
    const url = bulk.value ? '/api/admin/torrents/owner' : `/api/admin/torrents/${infoHashes[0]}/owner`;
    const { uploader, count, skipped } = await $fetch<{ uploader: { username: string }; count: number; skipped: number }>(url, {
      method: 'PUT', body: { user: owner.value, ...(bulk.value && { infoHashes }) },
    });
    const message = t(bulk.value ? 'torrents.transfer.bulkDone' : 'torrents.transfer.done', { user: uploader.username, count, skipped });
    if (skipped) notifications.warning(message);
    else notifications.success(message);
    emit('saved');
    emit('close');
  } catch (error) {
    const { data } = error as { data?: { message?: string; data?: { retryAfter?: number } } };
    const seconds = data?.data?.retryAfter;
    failure.value = seconds ? t('torrents.transfer.retry', { seconds }) : data?.message || t('torrents.transfer.failed');
  } finally {
    busy.value = false;
  }
}
</script>
