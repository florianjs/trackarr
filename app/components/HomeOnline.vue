<template>
  <section ref="root" class="card online" :aria-label="options.title || t('dashboard.online')">
    <div v-if="options.heading" class="card-header flex-wrap gap-2">
      <h2 class="flex items-center gap-2 text-sm font-medium">
        <span class="size-2 rounded-full bg-seed" aria-hidden="true" />
        {{ options.title || t('dashboard.online') }}
      </h2>
      <span class="text-xs text-text-secondary">{{ t('dashboard.onlineWindow') }}</span>
    </div>
    <ul v-if="names?.length" class="card-body flex flex-wrap gap-x-4 gap-y-2 text-sm">
      <li v-for="member in names" :key="member.id" class="min-w-0">
        <bdi v-if="preview">{{ member.username }}</bdi>
        <NuxtLink v-else :to="'/users/' + member.id" :prefetch="false" class="hover:underline underline-offset-4">
          <bdi>{{ member.username }}</bdi>
        </NuxtLink>
      </li>
    </ul>
    <p v-else class="card-body text-sm text-text-secondary">
      {{ failed ? t('dashboard.site.unavailable') : names ? t('dashboard.onlineEmpty') : t('common.loading') }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { useElementVisibility } from '@vueuse/core';
import type { BlockOptions } from '~~/shared/utils/homeOptions';

const props = defineProps<{ options: BlockOptions<'online'>; preview?: boolean; pageSlug?: string }>();
const { t } = useI18n();
const root = ref<HTMLElement | null>(null);
const onScreen = useElementVisibility(root);
const sample = ['Aster', 'Capella', 'Deneb', 'Mira', 'Orion', 'Polaris', 'Rigel', 'Vega']
  .map(username => ({ id: username, username }));
const members = ref<{ id: string; username: string }[]>();
const names = computed(() => props.preview ? sample.slice(0, props.options.count) : members.value);
const failed = ref(false);
let stopped = false;
let pending = false;
let next = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
async function refresh() {
  if (stopped || props.preview || !onScreen.value || document.hidden || pending || Date.now() < next) return;
  clearTimeout(timer);
  pending = true;
  try {
    members.value = await $fetch<{ id: string; username: string }[]>(props.pageSlug ? `/api/pages/${props.pageSlug}/online` : '/api/online');
    failed.value = false;
  } catch {
    members.value = undefined;
    failed.value = true;
  } finally {
    pending = false;
    next = Date.now() + 60_000;
    if (!stopped) timer = setTimeout(refresh, 60_000);
  }
}
watch(onScreen, refresh);
onMounted(() => {
  if (props.preview) return;
  document.addEventListener('visibilitychange', refresh);
  void refresh();
});
onUnmounted(() => {
  stopped = true;
  clearTimeout(timer);
  document.removeEventListener('visibilitychange', refresh);
});
</script>

<style scoped>
.online bdi { overflow-wrap:anywhere }
.online a:hover, .online a:focus-visible { color:rgb(var(--free)) }
</style>
