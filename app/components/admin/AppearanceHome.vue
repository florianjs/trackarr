<template>
  <p v-if="failed" role="alert">{{ t('appearance.home.loadFailed') }}</p>
  <fieldset v-else-if="draft" :disabled="busy" class="min-w-0">
    <AdminEditorGate>
    <AdminHomeOptions v-model="draft" />
    <div class="publish member-page">
      <span class="text-xs me-auto flex items-center gap-2" role="status">
        <Icon :name="dirty ? 'ph:pencil-simple' : published ? 'ph:broadcast' : 'ph:floppy-disk'" />
        {{ t(dirty ? 'appearance.unsaved' : published ? 'appearance.home.live' : 'appearance.home.draftSaved') }}
      </span>
      <button type="button" class="btn btn-secondary expand" :aria-label="t('appearance.home.preview')" @click="opened = true; preview?.showModal()">
        <Icon name="ph:arrows-out" /><span>{{ t('appearance.home.preview') }}</span>
      </button>
      <button type="button" class="btn btn-secondary" :disabled="!dirty" @click="save(false)">
        {{ t('appearance.home.saveDraft') }}
      </button>
      <button type="button" class="btn btn-primary" @click="save(true)">
        <Icon name="ph:broadcast" />{{ t('appearance.home.publish') }}
      </button>
    </div>
    </AdminEditorGate>
    <Teleport to="body">
    <dialog ref="preview" :aria-label="t('appearance.home.preview')" @close="opened = false"
      class="m-0 max-w-none max-h-none h-dvh w-screen bg-bg-primary text-text-primary">
      <HomeStudio v-if="opened" v-model="draft" @close="preview?.close()" />
    </dialog>
    </Teleport>
  </fieldset>
  <p v-else role="status">{{ t('common.loading') }}</p>
</template>

<script setup lang="ts">
import type { HomeSettings } from '~~/shared/utils/appearance';
import { previewLanguageKey } from '~/utils/home';
import { useNotificationStore } from '~/stores/notifications';

const props = defineProps<{ live: HomeSettings }>();
const emit = defineEmits<{ published: [home: HomeSettings] }>();
const { t } = useI18n();
provide(previewLanguageKey, ref(''));
const notifications = useNotificationStore();
const preview = ref<HTMLDialogElement>();
const opened = ref(false);
const busy = ref(true);
const failed = ref(false);
const draft = ref<HomeSettings>();
const saved = ref('');
const live = ref('');
const dirty = computed(() => JSON.stringify(draft.value) !== saved.value);
const published = computed(() => saved.value === live.value);

function editable(home: HomeSettings) {
  return { ...home, rule: home.rule ?? { category: '', sort: 'latest' as const, limit: 5, bannerOnly: false } };
}

onMounted(async () => {
  try {
    const stored = await $fetch('/api/admin/appearance/home');
    const current = stored.live ?? props.live;
    live.value = JSON.stringify(editable(current));
    saved.value = JSON.stringify(editable(stored.cinema ?? current));
    draft.value = JSON.parse(saved.value);
  } catch {
    failed.value = true;
  } finally {
    busy.value = false;
  }
});

async function save(publish: boolean) {
  if (busy.value || !draft.value) return;
  if (publish && !await requestConfirmation(t('appearance.home.confirm', { name: t('appearance.home.cinema') }))) return;
  busy.value = true;
  try {
    const result = await $fetch<HomeSettings>('/api/admin/appearance/home', {
      // This form does not edit the quest image: the server keeps the live one
      method: 'PUT', body: { home: { ...draft.value, questImage: undefined }, publish },
    });
    saved.value = JSON.stringify(editable(result));
    draft.value = JSON.parse(saved.value);
    if (publish) {
      live.value = saved.value;
      emit('published', result);
    }
    notifications.success(t(publish ? 'appearance.saved' : 'appearance.home.draftSaved'));
  } catch {
    notifications.error(t('appearance.saveFailed'));
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.publish { position:sticky; bottom:10px; z-index:5; display:flex; flex-wrap:wrap; align-items:center; gap:9px; margin-top:16px; padding:12px 16px; border-radius:16px; background:rgb(var(--surface)/.94); backdrop-filter:blur(20px); border:1px solid color-mix(in srgb,var(--tone) 22%,transparent); box-shadow:0 12px 36px #0002 }
.publish > span { color:var(--tone) }
@media(max-width:680px) {
  .publish { padding:9px; gap:6px; bottom:4px }
  .publish .btn { flex:1; font-size:12px; padding:6px 9px; white-space:normal }
  .publish > span { width:100% }
  .publish .expand { flex:0 0 38px; font-size:17px }
  .expand span { display:none }
}
@media(max-height:500px) { .publish { position:static } }
</style>
