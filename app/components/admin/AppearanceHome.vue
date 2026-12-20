<template>
  <p v-if="failed" role="alert">{{ t('appearance.home.loadFailed') }}</p>
  <fieldset v-else-if="drafts[selected]" :disabled="busy" class="min-w-0">
    <div class="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3">
      <button v-for="design in HOME_DESIGNS" :key="design" type="button"
        class="rounded-lg border p-2 text-start hover:bg-bg-hover"
        :class="selected === design ? 'border-free ring-2 ring-free/30' : 'border-border'"
        :aria-pressed="selected === design" @click="selected = design">
        <span class="sketch" :class="design" aria-hidden="true"><i /><i /><i /></span>
        <span class="flex items-center justify-between gap-1 mt-2 text-sm font-medium">
          {{ t('appearance.home.' + design) }}<Icon v-if="selected === design" name="ph:check-circle-fill" class="text-free" />
        </span>
        <span v-if="live.design === design" class="text-xs text-seed">{{ t('appearance.home.live') }}</span>
      </button>
    </div>
    <div class="mt-4 flex flex-wrap items-center gap-2">
      <button type="button" class="btn btn-secondary" @click="opened = true; preview?.showModal()">
        <Icon name="ph:arrows-out" />{{ t('appearance.home.preview') }}
      </button>
      <button type="button" class="btn btn-secondary ms-auto" @click="save(false)">
        {{ t('appearance.home.saveDraft') }}
      </button>
      <button type="button" class="btn btn-primary" @click="save(true)">
        <Icon name="ph:broadcast" />{{ t('appearance.home.publish') }}
      </button>
    </div>
    <AdminHomeOptions v-model="drafts[selected]" />
    <dialog ref="preview" @close="opened = false" class="m-0 max-w-none max-h-none h-dvh w-screen bg-bg-primary text-text-primary">
      <HomeStudio v-if="opened" v-model="drafts[selected]" @select="selected = $event" @close="preview?.close()" />
    </dialog>
  </fieldset>
</template>

<script setup lang="ts">
import { DEFAULT_APPEARANCE, HOME_DESIGNS, type HomeSettings } from '~~/shared/utils/appearance';
import { useNotificationStore } from '~/stores/notifications';

const props = defineProps<{ live: HomeSettings }>();
const emit = defineEmits<{ published: [home: HomeSettings] }>();
const { t } = useI18n();
const notifications = useNotificationStore();
const preview = ref<HTMLDialogElement>();
const opened = ref(false);
const busy = ref(true);
const failed = ref(false);
const selected = ref(props.live.design);
type Drafts = Record<HomeSettings['design'], HomeSettings>;
const drafts = ref({} as Drafts);

onMounted(async () => {
  try {
    const stored = await $fetch<Partial<Drafts>>('/api/admin/appearance/home');
    for (const design of HOME_DESIGNS) {
      const current = props.live.design === design ? props.live : DEFAULT_APPEARANCE.home;
      const home = { ...(stored[design] ?? current), design };
      if (design === 'crystal') home.blur ??= 34;
      if (design === 'gallery') home.fan ??= true;
      drafts.value[design] = home;
    }
  } catch {
    failed.value = true;
  } finally {
    busy.value = false;
  }
});

async function save(publish: boolean) {
  if (busy.value || (publish && !window.confirm(t('appearance.home.confirm', { name: t('appearance.home.' + selected.value) })))) return;
  busy.value = true;
  try {
    const saved = await $fetch<HomeSettings>('/api/admin/appearance/home', {
      method: 'PUT', body: { home: drafts.value[selected.value], publish },
    });
    drafts.value[saved.design] = saved;
    if (publish) emit('published', saved);
    notifications.success(t(publish ? 'appearance.saved' : 'appearance.home.draftSaved'));
  } catch {
    notifications.error(t('appearance.saveFailed'));
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.sketch { display:block; position:relative; height:88px; border-radius:6px; overflow:hidden; background:#151624 url('/images/designs/horizon.webp') center/cover }
.sketch i { position:absolute; background:white; width:28%; height:7px; top:42%; left:10%; border-radius:3px }
.sketch i:nth-child(2) { width:20%; top:58%; height:3px }
.sketch i:nth-child(3) { top:13%; height:3px; width:80%; opacity:.6 }
.crystal:before { content:''; position:absolute; inset:24% 54% 13% 5%; border-radius:6px; border:1px solid #fff6; background:#fff2; backdrop-filter:blur(8px) }
.gallery { background:#211e39 }
.gallery:after { content:''; position:absolute; width:25%; right:19%; height:65%; top:23%; transform:rotate(8deg); background:url('/images/designs/horizon.webp') center/cover; box-shadow:10px 0 #6695a1,-10px 0 #fb5 }
.editorial { background-position:80%; box-shadow:inset 65px 0 #efeef1 }
.editorial i { background:#222 }
.classic { background:#242531; border-left:22px solid #404252 }
.classic i:first-child { width:80%; height:40%; top:38%; background:#414356 }
</style>
