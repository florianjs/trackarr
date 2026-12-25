<template>
  <section class="space-y-4">
    <section ref="share" class="share">
      <h2><Icon name="ph:share-network" />{{ t('appearance.themeFile.title') }}</h2>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-secondary" @click="download(themeFile(appearance))"><Icon name="ph:download-simple" />{{ t('appearance.themeFile.export') }}</button>
        <button type="button" class="btn btn-secondary" @click="picker?.click()"><Icon name="ph:upload-simple" />{{ t('appearance.themeFile.import') }}</button>
      </div>
      <input ref="picker" type="file" accept=".json,application/json" class="hidden" :aria-label="t('appearance.themeFile.import')" @change="open" />
      <details>
        <summary>{{ t('appearance.myTemplates.contents') }} · JSON</summary>
        <p>{{ t('appearance.themeFile.hint') }}</p>
      </details>
    </section>
    <SavedThemes :appearance="appearance" @apply="apply" @download="download" />
    <h2 class="flex items-center gap-2 text-base font-semibold"><Icon name="ph:layout" />{{ t('appearance.templates.title') }}</h2>
    <p class="text-text-secondary">{{ t('appearance.templates.hint') }}</p>
    <button v-for="id in SITE_TEMPLATE_IDS" :key="id" type="button" class="template" :data-template="id"
      :aria-pressed="current === id" @click="appearance = applyTemplate(appearance, id)">
      <img :src="`/images/templates/${id}.webp`" alt="" width="640" height="400" loading="lazy" />
      <strong>{{ t(`appearance.templates.${id}.name`) }}</strong>
      <span>{{ t(`appearance.templates.${id}.text`) }}</span>
      <span v-if="withShoutbox(id)" class="warn">{{ t('appearance.layout.shoutboxWarning') }}</span>
    </button>
  </section>
</template>

<script setup lang="ts">
import { applyTemplate, SITE_TEMPLATE_IDS, type SiteTemplateId } from '~/utils/siteTemplates';
import SavedThemes from './SavedThemes.vue';
import { useNotificationStore } from '~/stores/notifications';
import { DEFAULT_APPEARANCE, type Appearance } from '~~/shared/utils/appearance';
import { applyThemeFile, MAX_THEME_FILE_SIZE, themeFile } from '~~/shared/utils/themeFile';

const props = defineProps<{ saving: boolean }>();
const share = ref<HTMLElement>();
onMounted(() => share.value?.scrollIntoView({ block: 'nearest' }));
const appearance = defineModel<Appearance>({ required: true });
const { t } = useI18n();
const withShoutbox = (id: SiteTemplateId) =>
  applyTemplate(DEFAULT_APPEARANCE, id).home.sections?.some((row) => row.id === 'shoutbox' && row.visible);
// Pressed until something the template sets is changed by hand
const current = computed(() => {
  const now = JSON.stringify(appearance.value);
  return SITE_TEMPLATE_IDS.find((id) => JSON.stringify(applyTemplate(appearance.value, id)) === now);
});

// ---- Theme files: made and read here, an import only changes the draft
const notifications = useNotificationStore();
const picker = ref<HTMLInputElement>();
function download(file: string, name = 'trackarr-theme') {
  const url = URL.createObjectURL(new Blob([file], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: name.replace(/[^\p{L}\p{N} _-]/gu, '_') + '.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function open() {
  const file = picker.value?.files?.[0];
  if (!file) return;
  const text = file.size <= MAX_THEME_FILE_SIZE ? await file.text().catch(() => '') : '';
  if (picker.value) picker.value.value = ''; // The same file can be chosen again
  pending.value = text;
}
// A file may finish reading while the previous draft is being published.
const pending = ref<string>();
watchEffect(() => {
  if (props.saving || pending.value === undefined) return;
  const text = pending.value;
  pending.value = undefined;
  apply(text);
});
function apply(text: string) {
  const next = applyThemeFile(appearance.value, text);
  if (!next) return notifications.error(t('appearance.themeFile.invalid'), t('appearance.themeFile.invalidHint'));
  appearance.value = next;
  notifications.success(t('appearance.themeFile.done'), t('appearance.themeFile.doneHint'));
}
</script>

<style scoped>
.template { display:block; width:100%; padding:8px 8px 12px; border-radius:12px; text-align:start; border:1px solid rgb(var(--line)) }
.template:hover { background:rgb(var(--hover)) }
.template[aria-pressed=true] { border-color:rgb(var(--free)); box-shadow:0 0 0 1px rgb(var(--free)) }
.template img { width:100%; height:auto; aspect-ratio:8/5; border-radius:7px; background:rgb(var(--raised)) }
.template strong { display:block; margin:10px 4px 2px; font-weight:600 }
.template span { display:block; margin-inline:4px; font-size:13px; color:rgb(var(--ink-2)) }
.template .warn { margin-top:6px; color:rgb(var(--leech)) }
.share { display:grid; gap:10px; padding:14px; background:rgb(var(--free)/.055); border:1px solid rgb(var(--free)/.24); border-radius:12px }
.share h2 { display:flex; align-items:center; gap:8px; font-size:15px; font-weight:600 }
.share h2 .iconify { color:rgb(var(--free)); font-size:19px }
.share button { flex:auto; font-size:13px; padding-inline:10px }
.share details { color:rgb(var(--ink-2)); font-size:12px }
.share summary { cursor:pointer }
.share p { margin-top:6px; line-height:1.55 }
.library + h2 { padding-top:16px; border-top:1px solid rgb(var(--line)) }
</style>
