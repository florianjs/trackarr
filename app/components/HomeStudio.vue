<template>
  <div ref="studio" :data-design="home.design" class="studio bg-bg-primary text-text-primary">
    <ShellFrame :home="home" :branding="branding ?? null" preview @search="open('info')" @preview="navigate">
      <template #transfer>
        <ShellTransferMeter preview class="hidden sm:flex" :uploaded="account.uploaded" :downloaded="account.downloaded" :freeleech="false" />
      </template>
      <template #account>
        <button type="button" class="flex items-center gap-2 rounded btn-ghost p-1" :aria-label="t('shell.user.open')" @click="open(locked ? 'info' : 'settings')">
          <span class="w-7 h-7 bg-bg-tertiary border border-border rounded-full grid place-items-center">
            <Icon name="ph:user" class="text-text-muted" />
          </span>
          <span class="hidden sm:block text-sm font-medium max-w-[10rem] truncate">{{ user?.username }}</span>
          <Icon name="ph:caret-down" class="text-xs text-text-muted" />
        </button>
      </template>
      <div class="flex-1 w-full showcase-page"
        @click.capture="captureLink">
        <HomeDashboard :home="home" preview />
      </div>
    </ShellFrame>
    <div class="fixed bottom-4 end-4 z-30 flex gap-2">
      <button class="btn btn-secondary" v-if="!locked" @click="open('settings')"><Icon name="ph:sliders" />{{ t('appearance.tabs.home') }}</button>
      <button class="btn btn-primary" @click="emit('close')">{{ t('common.close') }}</button>
    </div>
    <dialog ref="panel" class="panel" @click.self="panel?.close()">
      <div class="p-6 space-y-5">
        <h2 class="text-xl font-semibold">{{ t('appearance.home.' + home.design) }}</h2>
        <AdminHomeOptions v-if="settings" v-model="home" />
        <p v-else>{{ t('appearance.home.previewOnly') }}</p>
        <button type="button" class="btn btn-primary w-full" @click="panel?.close()">{{ t('common.close') }}</button>
      </div>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import type { HomeSettings } from '~~/shared/utils/appearance';
import type { HomeBranding, DashboardAccount } from '~/utils/home';

const emit = defineEmits<{ close: [] }>();
/** Locked: shows the layout being edited, without the home settings */
defineProps<{ locked?: boolean }>();
const home = defineModel<HomeSettings>({ required: true });
const { t } = useI18n();
const { user } = useUserSession();
const studio = ref<HTMLElement>();
const panel = ref<HTMLDialogElement>();
const settings = ref(false);
const { data: branding } = useSharedFetch<HomeBranding>('/api/branding');
const { data } = useFetch<{ account: DashboardAccount }>('/api/dashboard');
const account = computed(() => data.value?.account ?? { uploaded: 0, downloaded: 0 });
function navigate(path: string) {
  if (path === '/') studio.value?.scrollIntoView();
  else open('info');
}
function open(view: 'settings' | 'info') {
  settings.value = view === 'settings';
  panel.value?.showModal();
}
function captureLink(event: MouseEvent) {
  if (!(event.target instanceof Element) || !event.target.closest('a,button.btn-primary,button.underline')) return;
  event.preventDefault();
  event.stopPropagation();
  open('info');
}
</script>

<style scoped>
.studio { min-height:100dvh; padding-bottom:96px }
.panel { background:rgb(var(--surface)); color:rgb(var(--ink)); width:min(660px,93vw); max-height:84dvh; margin:auto; border:1px solid #ffffff26; border-radius:24px; box-shadow:0 24px 84px #0005 }
.panel::backdrop { background:#09071788; backdrop-filter:blur(10px) }
</style>
