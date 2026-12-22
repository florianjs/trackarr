<template>
  <div class="card">
    <div class="card-header">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <Icon name="ph:clock-bold" class="text-text-muted" />
          <h3
            class="text-sm font-medium text-text-primary"
          >
            {{ t('admin.pending.title') }}
          </h3>
        </div>
        <button
          @click="loadPending()"
          class="btn btn-ghost !p-2"
          :disabled="isLoading"
          :title="t('common.refresh')"
        >
          <Icon
            name="ph:arrows-clockwise-bold"
            :class="{ 'animate-spin': isLoading }"
          />
        </button>
      </div>
    </div>
    <div class="card-body">
      <div v-if="pending.length > 0" class="space-y-3">
        <div
          v-for="torrent in pending"
          :key="torrent.id"
          class="p-4 bg-bg-tertiary/50 rounded border border-border"
        >
          <div class="flex items-start justify-between gap-4">
            <div class="flex-1 min-w-0">
              <NuxtLink
                :to="`/torrents/${torrent.infoHash}`"
                class="text-sm font-bold text-text-primary hover:text-accent-primary transition-colors block truncate"
              >
                {{ torrent.name }}
              </NuxtLink>
              <div
                class="flex flex-wrap items-center gap-3 mt-2 text-xs text-text-muted"
              >
                <span class="flex items-center gap-1">
                  <Icon :name="torrent.federated ? 'ph:share-network' : 'ph:user-bold'" />
                  {{ torrent.federated ? t('federation.label') : torrent.uploader?.username || t('common.unknown') }}
                </span>
                <span class="flex items-center gap-1">
                  <Icon name="ph:folder-bold" />
                  {{ torrent.category?.name || t('admin.pending.uncategorized') }}
                </span>
                <span class="flex items-center gap-1">
                  <Icon name="ph:hard-drives-bold" />
                  {{ formatSize(torrent.size) }}
                </span>
                <span class="flex items-center gap-1">
                  <Icon name="ph:calendar-bold" />
                  {{ formatDate(torrent.createdAt) }}
                </span>
              </div>
              <NuxtLink v-if="user?.isAdmin && torrent.uploader && !torrent.federated"
                :to="{path:'/admin/succession',query:{pending:torrent.infoHash}}" class="block text-xs underline mt-2">
                {{ torrent.storageHold ? t('protection.storage') : t('succession.seal') }}
              </NuxtLink>
              <p v-else-if="torrent.storageHold" class="text-xs mt-2">{{ t('protection.storage') }}</p>
              <p
                v-if="torrent.description"
                class="text-xs text-text-muted mt-2 line-clamp-2"
              >
                {{ torrent.description }}
              </p>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <button
                v-if="!torrent.storageHold"
                @click="approve(torrent)"
                :disabled="processingId === torrent.id"
                class="btn btn-primary !px-3 !py-1.5 flex items-center gap-1 text-xs font-bold"
              >
                <Icon
                  v-if="processingId === torrent.id"
                  name="ph:circle-notch"
                  class="animate-spin"
                />
                <Icon v-else name="ph:check-bold" />
                <span>{{ t('common.approve') }}</span>
              </button>
              <button
                @click="reject(torrent)"
                :disabled="processingId === torrent.id"
                class="btn !px-3 !py-1.5 flex items-center gap-1 text-xs font-bold bg-error/10 text-error hover:bg-error/20 border border-error/30"
              >
                <Icon name="ph:x-bold" />
                <span>{{ t('common.reject') }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
      <div
        v-else-if="!isLoading"
        class="text-center py-12 border border-dashed border-border rounded bg-bg-primary/30"
      >
        <Icon
          name="ph:check-circle-bold"
          class="w-12 h-12 text-success/50 mx-auto mb-3"
        />
        <p
          class="text-xs font-bold text-text-muted"
        >
          {{ t('admin.pending.empty') }}
        </p>
        <p class="text-xs text-text-muted/70 mt-1">
          {{ t('admin.pending.allModerated') }}
        </p>
      </div>
      <ListPagination v-model:page="page" :pages="data?.pagination.pages ?? 0" anchor="main" />
      <div v-if="isLoading" class="flex justify-center py-12">
        <Icon
          name="ph:circle-notch"
          class="animate-spin text-text-muted w-6 h-6"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
const { t, locale } = useI18n();
const { user } = useUserSession();

interface PendingTorrent {
  federated: boolean;
  storageHold?: string|null;
  id: string;
  infoHash: string;
  name: string;
  size: number;
  description?: string;
  createdAt: string;
  uploader?: {
    id: string;
    username: string;
  };
  category?: {
    id: string;
    name: string;
  };
}

const { page, clampPage } = useListPage();
const { data, refresh: loadPending, pending: isLoading } = await useFetch<{
  data: PendingTorrent[]; pagination: { pages: number };
}>('/api/mod/torrents/pending', { query: { page } });
const pending = computed(() => data.value?.data ?? []);
clampPage(() => data.value?.pagination.pages);
const processingId = ref<string | null>(null);

async function approve(torrent: PendingTorrent) {
  processingId.value = torrent.id;
  try {
    await $fetch(`/api/mod/torrents/${torrent.infoHash}/approve`, {
      method: 'POST',
    });
    await loadPending();
  } catch {
    notifyFailure(t('admin.pending.approveFailed'));
  } finally {
    processingId.value = null;
  }
}

async function reject(torrent: PendingTorrent) {
  const reason = await requestReason(t('admin.pending.rejectPrompt'));
  if (reason === null) return; // User cancelled

  processingId.value = torrent.id;
  try {
    await $fetch(`/api/mod/torrents/${torrent.infoHash}/reject`, {
      method: 'POST',
      body: { reason },
    });
    await loadPending();
  } catch {
    notifyFailure(t('admin.pending.rejectFailed'));
  } finally {
    processingId.value = null;
  }
}

function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = bytes;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex++;
  }
  return `${size.toFixed(1)} ${units[unitIndex]}`;
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString(locale.value, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
</script>
