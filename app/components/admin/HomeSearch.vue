<template>
  <div class="space-y-2">
    <input ref="field" v-model="search" class="input w-full" type="search" maxlength="120"
      :aria-label="t('common.search')" :placeholder="t('appearance.home.find')" />
    <p v-if="error" role="alert">{{ t('common.error') }}</p>
    <p v-else-if="status === 'pending'" role="status">{{ t('common.loading') }}</p>
    <p v-else-if="!results.length" role="status">{{ t('appearance.home.empty') }}</p>
    <ul v-else class="max-h-56 overflow-y-auto divide-y divide-border">
      <li v-for="row of results" :key="row.infoHash">
        <button type="button" class="w-full flex items-center gap-3 p-2 text-sm text-start rounded-lg hover:bg-bg-tertiary"
          @click="emit('choose',row.infoHash)">
          <img class="w-16 h-10 object-cover rounded" alt="" :src="row.image" loading="lazy" />
          <span class="truncate">{{ row.name }}</span><Icon class="ms-auto shrink-0" name="ph:plus" />
        </button>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { posterFilms, type HomePoster } from '~/utils/home';
const { t } = useI18n();
const props = defineProps<{ picks: string[] }>();
const emit = defineEmits<{ choose: [hash: string] }>();
const field = ref<HTMLInputElement>();
onMounted(() => field.value?.focus());
const search = ref('');
const query = ref('');
watch(search, (value, _, cleanup) => {
  const timer = setTimeout(() => { query.value = value.trim(); }, 240);
  cleanup(() => clearTimeout(timer));
});
const { data, error, status } = useFetch<HomePoster[]>('/api/admin/appearance/selection', {
  key: 'home:search:' + useId(), method: 'POST', body: computed(() => ({ search: query.value })),
});
const results = computed(() => (data.value ?? []).flatMap(row => {
  const film = posterFilms([row])[0];
  return !film || props.picks.includes(row.infoHash) ? [] : [{ ...row, image: film.backdrop || film.image }];
}));
</script>
