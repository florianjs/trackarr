<template>
  <div class="card">
    <div class="card-header">
      <div class="flex items-center gap-2">
        <Icon name="ph:file-zip-bold" class="text-text-muted" />
        <h3 class="text-sm font-medium text-text-primary">{{ t('torrentArchive.title') }}</h3>
      </div>
    </div>
    <div class="card-body space-y-4">
      <p class="text-xs text-text-muted">{{ t('torrentArchive.description') }}</p>
      <p class="text-xs text-warning">{{ t('torrentArchive.passkey') }}</p>

      <p v-if="demo" class="text-xs text-text-muted">{{ t('torrentArchive.demo') }}</p>
      <p v-else-if="error" class="text-xs text-error">{{ t('torrentArchive.error') }}</p>
      <p v-else-if="!data" class="text-xs text-text-muted">{{ t('common.loading') }}</p>
      <p v-else-if="!data.parts.length" class="text-xs text-text-muted">{{ t('torrentArchive.empty') }}</p>
      <template v-else>
        <p v-if="data.parts.length > 1" class="text-xs text-text-muted">{{ t('torrentArchive.split') }}</p>
        <ul class="space-y-2">
          <li v-for="(part, i) in data.parts" :key="part.from" class="flex flex-wrap items-center gap-3">
            <a :href="link(part, i)" download class="btn btn-primary !py-2 text-xs">
              <Icon name="ph:download-simple-bold" />
              {{ data.parts.length > 1 ? t('torrentArchive.part', { number: i + 1 }) : t('torrentArchive.download') }}
            </a>
            <span class="text-xs text-text-muted">
              {{ t('torrentArchive.count', { count: part.count.toLocaleString(locale) }, part.count) }} · {{ formatSize(part.bytes) }}
            </span>
          </li>
        </ul>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ArchivePart } from '~~/server/utils/torrentArchive';

const { t, locale } = useI18n();
const demo = useDemoMode();
const { data, error } = useFetch<{ parts: ArchivePart[] }>('/api/admin/torrents/archive', { server: false });

function link(part: ArchivePart, index: number) {
  const query = new URLSearchParams({ from: part.from, to: part.to });
  if (data.value!.parts.length > 1) query.set('part', String(index + 1));
  return '/api/admin/torrents/archive/download?' + query;
}
</script>
