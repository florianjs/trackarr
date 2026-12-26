<template>
  <div class="studio">
    <header class="actions" :inert="busy" :aria-busy="busy">
      <NuxtLink class="btn btn-ghost" to="/admin/editor"><Icon name="ph:arrow-left" />{{ t('appearance.editor.title') }}</NuxtLink>
      <select class="input !w-auto max-w-full" :aria-label="t('sitePages.nav.label')" :value="current?.id ?? ''"
        @change="open($event.target as HTMLSelectElement)">
        <option value="">{{ t('sitePages.blank') }}</option>
        <option v-for="row in pages" :key="row.id" :value="row.id">{{ pageText(row.draft.titles,row.draft.fallback,locale) }} · {{ row.liveSlug ? t('appearance.home.live') : t('sitePages.draft') }}</option>
      </select>
      <button class="btn btn-secondary" @click="start('blank')">＋ {{ t('common.create') }}</button>
      <button v-if="current" class="btn btn-ghost" @click="duplicate">{{ t('sitePages.duplicate') }}</button>
      <button class="btn btn-ghost" @click="download"><Icon name="ph:download-simple" />{{ t('appearance.themeFile.export') }}</button>
      <button class="btn btn-ghost" @click="picker?.click()"><Icon name="ph:upload-simple" />{{ t('appearance.themeFile.import') }}</button>
      <input ref="picker" type="file" accept=".json,application/json" class="hidden" :aria-label="t('appearance.themeFile.import')" @change="openFile" />
      <span class="ms-auto text-sm text-text-secondary" role="status">{{ dirty ? t('appearance.unsaved') : notice }}</span>
      <button class="btn btn-secondary" :disabled="busy || !dirty" @click="save('save')">{{ t('sitePages.save') }}</button>
      <button class="btn btn-primary" :disabled="busy" @click="save('publish')"><Icon name="ph:broadcast" />{{ t('appearance.home.publish') }}</button>
    </header>
    <div v-if="error || problem" class="card p-4 text-sm" role="alert">
      {{ t(problem || 'plugins.failed') }}
      <button class="underline" @click="reload">{{ t('common.refresh') }}</button>
    </div>
    <div v-if="opened" class="card p-4 text-sm space-y-1" role="status">
      <p>{{ t('sitePages.file.opened') }}</p>
      <p v-if="opened.skipped">{{ t('sitePages.file.skipped', { count: opened.skipped }) }}</p>
      <p v-if="opened.categories">{{ t('sitePages.file.categories', { count: opened.categories }) }}</p>
    </div>
    <div class="workspace" :inert="busy">
      <aside class="card">
        <div v-if="!current" class="actions">
          <button v-for="kind in templates" :key="kind" class="btn btn-secondary" @click="start(kind)">{{ t('sitePages.'+kind) }}</button>
        </div>
        <div class="pair">
          <label>{{ t('common.language') }}
            <select v-model="language" class="input">
              <option v-for="lang in locales" :key="lang.code" :value="lang.code">{{ lang.name }}</option>
            </select>
          </label>
          <label>{{ t('plugins.fallback') }}
            <select v-model="draft.fallback" class="input">
              <option v-for="lang in locales" :key="lang.code" :value="lang.code">{{ lang.name }}</option>
            </select>
          </label>
        </div>
        <label>{{ t('plugins.title') }} · {{ language }}
          <input v-model="draft.titles[language]" dir="auto" maxlength="80" class="input" :placeholder="draft.titles[draft.fallback]" />
        </label>
        <label class="address"><span dir="ltr">/p/</span><input v-model="draft.slug" dir="ltr" class="input" maxlength="64" placeholder="cinema" :aria-label="t('sitePages.slug')" /></label>
        <div class="pair">
          <label>{{ t('sitePages.access') }}
            <select v-model="draft.audience" class="input">
              <option v-for="role in PAGE_ROLES" :key="role" :value="role">{{ t('sitePages.'+role) }}</option>
            </select>
          </label>
          <label>{{ t('sitePages.scene') }}
            <select v-model="draft.scene" class="input">
              <option :value="undefined">{{ t('common.disabled') }}</option>
              <option v-for="scene in SCENES" :key="scene" :value="scene">{{ t('plugins.'+scene) }}</option>
            </select>
          </label>
        </div>
        <label><input v-model="draft.menu" type="checkbox" /> {{ t('sitePages.menu') }}</label>
        <label v-if="draft.menu">{{ t('sitePages.label') }} · {{ language }}
          <input v-model="draft.labels[language]" class="input" dir="auto" maxlength="36" :placeholder="pageText(draft.titles,draft.fallback,language)" />
        </label>
        <AdminPageBlocks v-model="draft.blocks" :language="language" :disabled="view?.disabled ?? []" :hidden="view?.hidden ?? {}" />
        <fieldset v-if="sampled" class="pair">
          <legend class="text-sm">{{ t('sitePages.when.sample') }}</legend>
          <label>{{ t('sitePages.when.age') }}
            <input v-model.number="sample.days" class="input" type="number" min="0" max="36500" />
          </label>
          <label>{{ t('sitePages.when.ratio') }}
            <input v-model.number="sample.ratio" class="input" type="number" min="0" step="0.05" :placeholder="t('sitePages.when.noDownload')" />
          </label>
        </fieldset>
        <div v-if="current" class="actions">
          <button v-if="current.liveSlug" class="btn btn-ghost" @click="save('unpublish')">{{ t('sitePages.unpublish') }}</button>
          <button class="btn btn-ghost" @click="save('archive')">{{ t('sitePages.archive') }}</button>
        </div>
      </aside>
      <div class="canvas">
        <div class="actions">
          <label>{{ t('plugins.preview') }}
            <select v-model="role" class="input !w-auto">
              <option v-for="value in PAGE_ROLES" :key="value" :value="value">{{ t('sitePages.' + value) }}</option>
            </select>
          </label>
          <button class="btn btn-secondary" :aria-pressed="mobile" @click="mobile = !mobile">
            <Icon :name="mobile ? 'ph:desktop' : 'ph:device-mobile'" />{{ t(mobile ? 'appearance.editor.desktop' : 'appearance.editor.phone') }}
          </button>
          <NuxtLink v-if="current?.liveSlug" :to="'/p/' + current.liveSlug" class="text-free underline">/p/{{ current.liveSlug }} ↗</NuxtLink>
        </div>
        <p v-if="previewMessage" class="card p-6" role="status">{{ t(previewMessage) }}</p>
        <SitePage v-else-if="view" preview :view="view" :language="language" :dir="language === 'ar' ? 'rtl' : 'ltr'"
          :class="{ mobile }" :aria-busy="loading" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { SCENES } from '~~/shared/utils/scenes';
import { APPEARANCE_LOCALES } from '~~/shared/utils/appearance';
import { PAGE_ROLES, pageAllowed, pageSchema, pageText, type PageEdit, type PageDraft, type PageRole, type PageChange, type PageView } from '~~/shared/utils/sitePages';
import { MAX_PAGE_FILE_SIZE, openPageFile, pageFile, type OpenedPage } from '~~/shared/utils/pageFile';
import { pageTemplate } from '~/utils/pageTemplates';
definePageMeta({ middleware: 'admin' });
const { t, locale, locales } = useI18n();
const { user } = useUserSession();
const { data: pages, refresh, error } = await useFetch<PageEdit[]>('/api/admin/pages');
const templates = ['cinema','community'] as const;
const initial = APPEARANCE_LOCALES.find(code => code === locale.value) ?? 'en';
const current = ref<PageEdit>();
const draft = ref<PageDraft>(pageTemplate('blank', initial, t));
const original = ref(JSON.stringify(draft.value));
const dirty = computed(() => original.value !== JSON.stringify(draft.value));
const language = ref(initial);
const role = ref<PageRole>('member');
const view = ref<PageView>();
// Stands in for a real member in the preview. No ratio means no download yet.
const sample = ref<{ days: number | ''; ratio: number | '' }>({ days: 1, ratio: 1 });
const sampled = computed(() => draft.value.blocks.some(block => block.when?.age || block.when?.ratio));
const mobile = ref(false);
const loading = ref(false);
const busy = ref(false);
const notice = ref('');
const problem = ref('');
const previewMessage = ref('sitePages.instructions');
const opened = ref<Omit<OpenedPage, 'draft'>>();
const canLeave = () => !busy.value && (!dirty.value || window.confirm(t('appearance.editor.leave')));
onBeforeRouteLeave(canLeave);
function load(row?: PageEdit) {
  current.value = row;
  draft.value = row ? JSON.parse(JSON.stringify(row.draft)) : pageTemplate('blank', initial, t);
  original.value = JSON.stringify(draft.value);
  language.value = draft.value.fallback;
  role.value = draft.value.audience;
  notice.value = problem.value = '';
  opened.value = undefined;
}
if (pages.value?.length) load(pages.value[0]);
function open(input: HTMLSelectElement) {
  if (canLeave()) load(pages.value?.find(page => page.id === input.value));
  else input.value = current.value?.id ?? '';
}
function start(kind: typeof templates[number] | 'blank') {
  if (!canLeave()) return;
  load();
  draft.value = pageTemplate(kind, initial, t);
}
function duplicate() {
  current.value = undefined;
  draft.value.slug = draft.value.slug.slice(0,59).replace(/-$/, '') + '-copy';
  draft.value.blocks.forEach(block => { block.id = crypto.randomUUID(); });
  original.value = '';
  problem.value = '';
}
// ---- Page files: made and read here, an import is a new draft until saved
const picker = ref<HTMLInputElement>();
function download() {
  const page = pageSchema.safeParse(draft.value);
  problem.value = page.success ? '' : 'sitePages.instructions';
  if (!page.success) return;
  const url = URL.createObjectURL(new Blob([pageFile(page.data)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: `trackarr-page-${page.data.slug}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function openFile() {
  const file = picker.value?.files?.[0];
  if (!file) return;
  const text = file.size <= MAX_PAGE_FILE_SIZE ? await file.text().catch(() => '') : '';
  if (picker.value) picker.value.value = ''; // The same file can be chosen again
  const taken = new Set((pages.value ?? []).flatMap(row => [row.draft.slug, row.liveSlug ?? '']));
  const page = openPageFile(text, taken);
  if (!page) { problem.value = 'sitePages.file.invalid'; return; }
  if (!canLeave()) return;
  load();
  draft.value = page.draft;
  language.value = page.draft.fallback;
  role.value = page.draft.audience;
  opened.value = { skipped: page.skipped, categories: page.categories };
}

async function reload() {
  if (!canLeave()) return;
  const id = current.value?.id;
  await refresh();
  if (!error.value) load(pages.value?.find(page => page.id === id));
}

// Start the debounced server preview only after hydration. The initial
// editor and its read-only preview must agree on the first render.
const mounted = ref(false);
onMounted(() => { mounted.value = true; });
watch([draft,role,sample,mounted], ([doc, audience, person], _, cleanup) => {
  const valid = pageSchema.safeParse(doc);
  let cancelled = false;
  loading.value = true;
  if (!valid.success || !view.value || !pageAllowed(doc.audience, audience) || view.value.page.slug !== doc.slug) {
    previewMessage.value = valid.success ? 'common.loading' : 'sitePages.instructions';
    view.value = undefined;
  }
  if (!valid.success) { loading.value = false; return; }
  const timer = setTimeout(async () => {
    try {
      const result = await $fetch<PageView>('/api/admin/pages/preview', {
        method: 'POST', body: { draft: valid.data, role: audience,
          member: { days: Math.floor(person.days || 0), ratio: person.ratio === '' ? null : person.ratio } },
      });
      if (cancelled) return;
      view.value = result;
      previewMessage.value = '';
    } catch (e) {
      if (!cancelled) previewMessage.value = (e as { statusCode?: number }).statusCode === 403 ? 'sitePages.denied' : 'plugins.blockFailed';
    } finally { if (!cancelled) loading.value = false; }
  }, 400);
  cleanup(() => { cancelled = true; clearTimeout(timer); });
}, { deep: true, immediate: false });

async function save(action: PageChange['action']) {
  if (busy.value) return;
  const edit = action === 'save' || action === 'publish';
  if (edit && (!pageSchema.safeParse(draft.value).success || (action === 'publish' && !draft.value.blocks.length))) {
    problem.value = 'sitePages.instructions';
    return;
  }
  if (!edit && dirty.value && !canLeave()) return;
  if (action !== 'save' && !window.confirm(t('sitePages.confirm', { action: t(action === 'publish' ? 'appearance.home.publish' : 'sitePages.' + action), slug: edit ? draft.value.slug : current.value?.liveSlug ?? current.value?.draft.slug }))) return;
  busy.value = true;
  try {
    const row = await $fetch<PageEdit>('/api/admin/pages', { method: 'PUT', body: {
      id: current.value?.id, revision: current.value?.revision ?? 0, action, draft: edit ? draft.value : undefined,
    } });
    load(action === 'archive' ? undefined : row);
    notice.value = t('common.saved');
    await Promise.all([refresh(), refreshNuxtData('site-pages:' + user.value?.id)]);
  } catch (e) {
    const err = e as { statusCode?: number; data?: { statusMessage?: string } };
    problem.value = err.statusCode === 409
      ? err.data?.statusMessage === 'Slug taken' ? 'sitePages.taken' : 'sitePages.conflict'
      : 'plugins.failed';
  } finally { busy.value = false; }
}
</script>

<style scoped>
.studio,.workspace,aside,.pair { display:grid; gap:16px; min-width:0 }
.studio { grid-template-columns:minmax(0,1fr) }
.actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px }
.workspace { grid-template-columns:minmax(305px,350px) minmax(0,1fr); align-items:start; gap:clamp(16px,2vw,32px) }
aside { padding:18px; font-size:.88rem; grid-template-columns:minmax(0,1fr) }
.pair { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px }
.input { width:100%; min-width:0; margin-top:5px }
.address { display:flex; gap:8px; align-items:center; font-family:monospace }
.canvas { position:sticky; top:86px; max-height:calc(100dvh - 106px); overflow:auto; min-width:0; padding:0 6px 12px }
.canvas .actions { margin-bottom:18px; font-size:.9rem }
.mobile { max-width:390px; margin:auto }
@media (max-width:1080px) { .workspace { grid-template-columns:minmax(0,1fr) } .canvas { position:static; max-height:none } }
</style>
