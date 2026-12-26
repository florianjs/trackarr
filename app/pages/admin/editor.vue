<template>
  <div class="site-editor admin-shell bg-bg-primary text-text-primary" data-design="cinema">
    <ShellFeedback />
    <header>
      <NuxtLink to="/admin/branding" class="btn btn-ghost" :aria-label="t('common.close')"><Icon name="ph:x" /></NuxtLink>
      <h1>{{ t('appearance.editor.title') }}</h1>
      <NuxtLink to="/admin/pages" class="btn btn-secondary"><Icon name="ph:article" />{{ t('sitePages.nav.label') }}</NuxtLink>
      <div class="group">
        <button type="button" class="btn btn-ghost" :disabled="!canUndo || saving" :aria-label="t('appearance.editor.undo')" :title="t('appearance.editor.undo')" @click="travel(-1)"><Icon name="ph:arrow-u-up-left" /></button>
        <button type="button" class="btn btn-ghost" :disabled="!canRedo || saving" :aria-label="t('appearance.editor.redo')" :title="t('appearance.editor.redo')" @click="travel(1)"><Icon name="ph:arrow-u-up-right" /></button>
      </div>
      <div class="group devices" role="group" :aria-label="t('appearance.editor.screen')">
        <button v-for="(icon, id) in deviceIcons" :key="id" type="button" class="btn btn-ghost" :aria-pressed="device === id"
          :aria-label="t('appearance.editor.' + id)" :title="t('appearance.editor.' + id)" @click="device = id"><Icon :name="icon" /></button>
      </div>
      <ThemeSwitcher />
      <span class="status" role="status">{{ t(dirty ? 'appearance.unsaved' : 'appearance.home.live') }}</span>
      <button type="button" class="btn btn-secondary" :disabled="!dirty || saving" @click="draft = copyAppearance(saved!)">{{ t('appearance.discard') }}</button>
      <button type="button" class="btn btn-primary" :disabled="!dirty || saving" @click="publish"><Icon name="ph:broadcast" />{{ t('appearance.home.publish') }}</button>
    </header>

    <p v-if="failed" role="alert" class="p-6">{{ t('appearance.home.loadFailed') }}</p>
    <div v-else-if="draft" class="work" :inert="saving">
      <aside class="layers" :aria-label="t('appearance.editor.layers')">
        <button v-for="part in parts" :key="part.key" type="button" class="layer" :aria-pressed="area === part.key" @click="select(part.key)">
          <Icon :name="part.icon" /><span>{{ part.text }}</span>
        </button>
        <h2>{{ t('appearance.editor.blocks') }}</h2>
        <button v-for="row in visible" :key="row.id" type="button" class="layer" :data-layer="row.id" :aria-pressed="selected === 'block:' + row.id" @click="select('block:' + row.id, true)">
          <Icon :name="blockIcon(row.id)" /><span>{{ blockLabel(row.id) }}</span>
          <Icon v-if="shown && !shown.includes(row.id)" name="ph:eye-slash" class="ms-auto opacity-60" :title="t('appearance.editor.nothing')" />
        </button>
        <h2>{{ t('appearance.editor.add') }}</h2>
        <button v-for="row in rows.filter((item) => !item.visible)" :key="row.id" type="button" class="layer off" :data-add="row.id" @click="add(row.id)">
          <Icon :name="blockIcon(row.id)" /><span>{{ blockLabel(row.id) }}</span><Icon name="ph:plus" class="ms-auto" />
        </button>
      </aside>

      <div ref="stage" class="stage">
        <div class="sheet" :style="{ width: width * scale + 'px', height: '100%' }">
          <iframe ref="frame" src="/admin/canvas" :title="t('appearance.editor.title')"
            :style="{ width: width + 'px', height: stageHeight / scale + 'px', transform: `scale(${scale})` }" />
        </div>
      </div>

      <aside class="inspector" :aria-label="t('appearance.editor.settings')">
        <p v-if="stored" class="note">{{ t('appearance.editor.draftFound') }}
          <button type="button" class="underline" @click="draft.home = stored; stored = undefined">{{ t('appearance.editor.resume') }}</button>
        </p>
        <div v-if="replacing" class="note" role="status">{{ t('appearance.editor.imageChanged') }}
          <img :src="replacing.questImage!" alt="" class="my-2 max-h-40 w-full rounded object-contain" />
          <button type="button" class="underline" @click="keepPublishedImage">{{ t('appearance.editor.imageKeep') }}</button>
        </div>
        <template v-if="block">
          <h2><Icon :name="blockIcon(block.id)" />{{ blockLabel(block.id) }}</h2>
          <p v-if="shown && block.visible && !shown.includes(block.id)" class="note">{{ t('appearance.editor.nothing') }}</p>
          <NuxtLink v-if="isPlugin(block.id)" to="/admin/plugins" target="_blank" class="note underline">{{ t('plugins.nav.label') }} ↗</NuxtLink>
          <p v-if="block.id === 'quests'" class="note">{{ t('quests.preview') }}</p>
          <p v-if="block.id === 'shoutbox'" class="note warn">{{ t('appearance.layout.shoutboxWarning') }}</p>
          <label class="row">{{ t('appearance.editor.visible') }}
            <ToggleSwitch :model-value="block.visible" :aria-label="t('appearance.editor.visible')" :disabled="block.visible && visible.length === 1" @update:model-value="change(block.id, { visible: $event })" />
          </label>
          <label v-if="!FULL_WIDTH_BLOCKS.includes(block.id)" class="row">{{ t('appearance.layout.half') }}
            <ToggleSwitch :model-value="Boolean(block.half)" :aria-label="t('appearance.layout.half')" @update:model-value="change(block.id, { half: $event || undefined })" />
          </label>
          <label v-if="block.id === 'downloads' || block.id === 'comments'" class="row">{{ t('admin.layout.panorama') }}
            <ToggleSwitch :model-value="Boolean(block.panorama)" :aria-label="t('admin.layout.panorama')" @update:model-value="change(block.id, { panorama: $event })" />
          </label>
          <AdminBlockOptions :key="block.id" :block="block.id" :hidden="block.panorama ? ['numbers', 'posters', 'cover'] : []"
            :model-value="block.options" @update:model-value="change(block.id, { options: $event })">
            <template #questImage>
              <AdminQuestImage :src="draft.home.questImage" :selected="block.options?.questBackdrop === 'custom'"
                :position="draft.home.questFocus ?? 50" @change="setQuestImage" @select="selectQuestImage"
                @focus="draft.home.questFocus = $event === 50 ? undefined : $event" />
            </template>
          </AdminBlockOptions>
          <AdminHomeOptions v-if="block.id === 'hero'" v-model="draft.home" banner />
        </template>
        <template v-else-if="area === 'menu' || area === 'bar' || area === 'account'">
          <label v-if="area === 'bar'" class="block mb-6">{{ t('appearance.home.header') }}
            <select v-model="draft.home.header" class="input mt-1">
              <option v-for="id in HOME_HEADERS" :key="id" :value="id">{{ t('appearance.home.' + id) }}</option>
            </select>
          </label>
          <AdminAppearanceLayout :key="area" v-model="draft" v-model:editing="editing" :only="area" />
        </template>
        <AdminSiteTemplates v-else-if="area === 'templates'" :model-value="draft" :saving="saving || confirming"
          @update:model-value="record(); draft = $event" />
        <template v-else>
          <h2><Icon name="ph:palette" />{{ t('appearance.editor.style') }}</h2>
          <AdminAppearanceTheme v-model="draft" />
          <AdminAppearanceTypography v-model="draft" />
        </template>
      </aside>
    </div>
    <p v-else role="status" class="p-6">{{ t('common.loading') }}</p>
  </div>
</template>

<script setup lang="ts">
import { useElementSize, useEventListener, watchDebounced } from '@vueuse/core';
import { useNotificationStore } from '~/stores/notifications';
import { isPlugin } from '~~/shared/utils/sitePlugins';
import { keyId, onFrameMessage, type CanvasMessage, type EditorMessage } from '~/utils/siteEditor';
import { FULL_WIDTH_BLOCKS, HOME_HEADERS, homeSections, type Appearance, type HomeBlock, type HomeSettings } from '~~/shared/utils/appearance';
import { blockOptions, cleanOptions } from '~~/shared/utils/homeOptions';
import { menuGroups, moveNextTo, placeNavEntry, siteLayoutSchema, type NavEntry } from '~~/shared/utils/siteLayout';

definePageMeta({ layout: false, middleware: 'admin' });

const { t } = useI18n();
const notifications = useNotificationStore();
const { blockLabel, blockIcon } = useHomeBlocks();
useHead({ title: () => t('appearance.editor.title') });

// ---- Draft. The live settings stay in useAppearance(), so this page keeps
// readable colours whatever is being tried in the frame
const live = useAppearance();
const saved = ref<Appearance>();
const draft = ref<Appearance>();
const stored = ref<HomeSettings>();
const failed = ref(false);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const dirty = computed(() => Boolean(draft.value) && !same(draft.value, saved.value));
const editable = (home: HomeSettings): HomeSettings =>
  ({ ...home, rule: home.rule ?? { category: '', sort: 'latest', limit: 5, bannerOnly: false } });

// Snapshots of the draft; a pause in typing makes one step
const steps = ref<string[]>([]);
const at = ref(-1);
function record() {
  const step = JSON.stringify(draft.value);
  if (!step || step === steps.value[at.value]) return;
  steps.value = [...steps.value.slice(0, at.value + 1), step].slice(-60);
  at.value = steps.value.length - 1;
  for (const url of localImages.keys()) {
    if (!steps.value.some(step => step.includes(url))) {
      URL.revokeObjectURL(url);
      localImages.delete(url);
    }
  }
}
function travel(by: -1 | 1) {
  if (saving.value) return;
  record(); // A change made less than a pause ago
  const step = steps.value[at.value + by];
  if (!step) return;
  at.value += by;
  draft.value = JSON.parse(step);
}
watchDebounced(draft, record, { deep: true, debounce: 250 });
const canUndo = computed(() => at.value > 0);
const canRedo = computed(() => at.value < steps.value.length - 1);

onMounted(async () => {
  try {
    const homes = await $fetch('/api/admin/appearance/home');
    const home = editable(homes.live ?? live.value.home);
    saved.value = copyAppearance({ ...live.value, home });
    draft.value = copyAppearance(saved.value);
    if (homes.cinema && !same(editable(homes.cinema), home)) stored.value = editable(homes.cinema);
    record();
  } catch {
    failed.value = true;
  }
});

// Object URLs keep image bytes out of both the undo stack and the preview messages.
const localImages = new Map<string, File>();
function releaseImages() {
  for (const url of localImages.keys()) URL.revokeObjectURL(url);
  localImages.clear();
}
onUnmounted(releaseImages);
function selectQuestImage() {
  const row = rows.value.find(row => row.id === 'quests');
  if (row) change('quests', { options: { ...row.options, questBackdrop: 'custom' } });
}
function setQuestImage(file: File | null) {
  if (!draft.value) return;
  if (saving.value || confirming.value) {
    waitingImage.value = { file };
    return;
  }
  const home = draft.value.home;
  home.questFocus = undefined;
  if (file) {
    const url = URL.createObjectURL(file);
    localImages.set(url, file);
    home.questImage = url;
    selectQuestImage();
  } else {
    home.questImage = saved.value?.home.questImage ? null : undefined;
    const options = rows.value.find(row => row.id === 'quests')?.options;
    if (options?.questBackdrop === 'custom') {
      change('quests', { options: cleanOptions('quests', { ...options, questBackdrop: 'beacon' }) });
    }
  }
}

function publication(home: HomeSettings, appearance?: Omit<Appearance, 'home'>) {
  const image = home.questImage && localImages.get(home.questImage);
  if (!image) return { home, publish: true, replaces: saved.value?.home.questImage ?? null, appearance };
  const form = new FormData();
  form.append('home', JSON.stringify({ ...home, questImage: saved.value?.home.questImage }));
  form.append('image', image);
  if (appearance) form.append('appearance', JSON.stringify(appearance));
  return form;
}

// The image published while this admin was choosing one: shown before a retry deletes it.
const published = ref<Pick<HomeSettings, 'questImage' | 'questFocus'>>();
const replacing = computed(() => {
  const mine = draft.value?.home.questImage;
  return published.value?.questImage && mine && localImages.has(mine) ? published.value : undefined;
});
function keepPublishedImage() {
  if (draft.value && published.value) Object.assign(draft.value.home, published.value);
}
// The live image changed: another admin, or a publication whose answer was lost.
// Learn its address, or every new attempt is refused. The draft stays.
async function resyncQuestImage() {
  const homes = await $fetch('/api/admin/appearance/home').catch(() => null);
  if (!homes || !saved.value || !draft.value) return;
  const { questImage: current, questFocus } = homes.live;
  // Only one uploaded image exists at a time: any other address is dead, in the undo history too.
  // A removal is dropped as well: it was meant for the image that is gone.
  const questRow = (home: HomeSettings) => home.sections?.find(row => row.id === 'quests');
  const wasSelected = questRow(saved.value.home)?.options?.questBackdrop === 'custom';
  const update = (look: Appearance) => {
    const { home } = look;
    if ((home.questImage && localImages.has(home.questImage)) || (home.questImage ?? null) === (current ?? null)) return look;
    const removed = home.questImage === null;
    Object.assign(home, { questImage: current, questFocus }); // The framing belongs to the image
    const row = questRow(home);
    // The removal had also left the uploaded image for the default background
    if (current && removed && wasSelected && row && blockOptions('quests', row.options).questBackdrop === 'beacon') {
      row.options = { ...row.options, questBackdrop: 'custom' };
    }
    if (!current && row?.options?.questBackdrop === 'custom') {
      row.options = cleanOptions('quests', { ...row.options, questBackdrop: 'beacon' });
    }
    return look;
  };
  steps.value = steps.value.map(step => JSON.stringify(update(JSON.parse(step))));
  update(draft.value);
  Object.assign(saved.value.home, { questImage: current, questFocus });
  published.value = { questImage: current, questFocus };
}

const saving = ref(false);
const confirming = ref(false); // An import read meanwhile waits: it would be lost
// Same for an image still being checked when the publication starts.
const waitingImage = shallowRef<{ file: File | null }>();
watch([saving, confirming], () => {
  if (saving.value || confirming.value || !waitingImage.value) return;
  const { file } = waitingImage.value;
  waitingImage.value = undefined;
  setQuestImage(file);
});
async function publish() {
  const next = draft.value;
  if (!next || !saved.value || saving.value) return;
  if (!siteLayoutSchema.safeParse(next.layout).success) {
    notifications.error(t('appearance.saveFailed'), t('appearance.layout.invalid'));
    return;
  }
  confirming.value = true;
  const confirmed = await requestConfirmation(t('appearance.editor.confirm'));
  confirming.value = false;
  if (!confirmed) return;
  saving.value = true;
  try {
    const { home: nextHome, ...general } = next;
    const generalChanged = !same({ ...next, home: null }, { ...saved.value, home: null });
    if (same(nextHome, saved.value.home)) {
      if (generalChanged) {
        const result = await $fetch<Appearance>('/api/admin/appearance', { method: 'PUT', body: { ...general, home: saved.value.home } });
        live.value = copyAppearance(result);
        saved.value = copyAppearance({ ...result, home: saved.value.home });
      }
    } else {
      // One request: a refused image must not leave the other settings live alone
      const answer = await $fetch<Appearance | HomeSettings>('/api/admin/appearance/publish', {
        method: 'PUT', body: publication(nextHome, generalChanged ? general : undefined),
      });
      const result = 'home' in answer ? answer : { ...live.value, home: answer };
      // An old image is removed on replacement. History must not restore a dead URL.
      if (localImages.size || saved.value.home.questImage !== result.home.questImage) {
        steps.value = [];
        at.value = -1;
        releaseImages();
      }
      live.value = copyAppearance(result);
      saved.value = copyAppearance({ ...result, home: editable(result.home) });
      stored.value = undefined;
      published.value = undefined;
    }
    draft.value = copyAppearance(saved.value);
    record();
    notifications.success(t('appearance.saved'));
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 409) await resyncQuestImage();
    notifications.error(t('appearance.saveFailed'), (error as { data?: { message?: string } }).data?.message);
  } finally {
    saving.value = false;
  }
}

onBeforeRouteLeave(async () => {
  if (dirty.value && !await requestConfirmation(t('appearance.editor.leave'))) return false;
});
useEventListener('beforeunload', (event) => { if (dirty.value) event.preventDefault(); });

// ---- Selection
const selected = ref('style');
const editing = ref('');
const shown = ref<string[]>();
const area = computed(() => keyId(selected.value, 'nav') ? 'menu' : selected.value);
const parts = computed(() => [
  { key: 'templates', icon: 'ph:layout', text: t('appearance.templates.title') },
  { key: 'style', icon: 'ph:palette', text: t('appearance.editor.style') },
  { key: 'menu', icon: 'ph:sidebar-simple', text: t('appearance.layout.menu') },
  { key: 'bar', icon: 'ph:browser', text: t('appearance.layout.bar') },
  { key: 'account', icon: 'ph:user-circle', text: t('appearance.layout.account') },
]);
const rows = computed(() => draft.value ? homeSections(draft.value.home) : []);
const visible = computed(() => rows.value.filter((row) => row.visible));
const block = computed(() => rows.value.find((row) => row.id === keyId(selected.value, 'block')));

async function select(key: string, reveal = false) {
  selected.value = key;
  editing.value = keyId(key, 'nav');
  push(reveal);
  await nextTick();
  if (editing.value) document.querySelector(`.inspector [data-entry="${CSS.escape(editing.value)}"]`)?.scrollIntoView({ block: 'nearest' });
}

// ---- Changes
type Row = ReturnType<typeof homeSections>[number];
const setRows = (next: Row[]) => { draft.value!.home.sections = next; };
function change(id: HomeBlock, changes: Partial<Row>) {
  setRows(rows.value.map((row) => row.id === id ? { ...row, ...changes } : row));
}
/** Right after the selected block, else at the end of the page */
async function add(id: HomeBlock) {
  const last = block.value?.visible ? block.value.id : visible.value.at(-1)!.id;
  setRows(moveNextTo(rows.value, id, last, true).map((row) => row.id === id ? { ...row, visible: true } : row));
  await nextTick();
  select('block:' + id, true);
}
function move(key: string, target: string, after: boolean) {
  const id = keyId(key, 'block');
  if (id) return setRows(moveNextTo(rows.value, id, keyId(target, 'block'), after));
  const groups = menuGroups(draft.value!.layout);
  const to = groups.find((group) => group.items.some((item) => item.id === keyId(target, 'nav')));
  if (!to) return;
  const others = to.items.filter((item) => item.id !== keyId(key, 'nav'));
  const index = others.findIndex((item) => item.id === keyId(target, 'nav')) + (after ? 1 : 0);
  draft.value!.layout.nav.groups = placeNavEntry(groups, keyId(key, 'nav'), to.id, index);
}
function hide(key: string) {
  const id = keyId(key, 'block');
  if (id) {
    if (visible.value.length > 1) change(id as HomeBlock, { visible: false });
  } else if (key !== 'nav:admin') { // Always there, to come back to these settings
    draft.value!.layout.nav.groups = menuGroups(draft.value!.layout).map((group) => ({
      ...group, items: group.items.map((item): NavEntry => item.id === keyId(key, 'nav') ? { ...item, hidden: true } : item),
    }));
  }
}

// ---- Frame
const frame = ref<HTMLIFrameElement>();
const ready = ref(false);
function push(reveal = false) {
  if (!ready.value || !draft.value) return;
  const message: EditorMessage = { type: 'state', appearance: copyAppearance(draft.value), selected: selected.value, reveal };
  frame.value?.contentWindow?.postMessage(message, location.origin);
}
watch(draft, () => push(), { deep: true, flush: 'post' });
onFrameMessage<CanvasMessage>(() => frame.value?.contentWindow, (message) => {
  if (message.type === 'ready') { ready.value = true; push(); }
  else if (message.type === 'shown') shown.value = message.blocks;
  else if (message.type === 'select') select(message.key);
  else if (message.type === 'history') travel(message.step);
  else if (message.type === 'hide') { hide(message.key); select(keyId(message.key, 'nav') ? 'menu' : 'style'); }
  else if (message.type === 'move') { move(message.key, message.target, message.after); select(message.key); }
  else if (message.type === 'width') { const row = block.value; if (row) change(row.id, { half: !row.half || undefined }); }
  else if (message.type === 'step') {
    const list = visible.value;
    const other = list[list.findIndex((row) => 'block:' + row.id === message.key) + message.step];
    if (other) { move(message.key, 'block:' + other.id, message.step === 1); push(true); }
  }
});
useEventListener('keydown', (event) => {
  if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
  if (event.target instanceof Element && event.target.closest('input,textarea')) return; // The field has its own undo
  event.preventDefault();
  travel(event.shiftKey ? 1 : -1);
});

// Real width inside, scaled to fit: the page keeps its own breakpoints
const deviceIcons = { desktop: 'ph:desktop', tablet: 'ph:device-tablet', phone: 'ph:device-mobile' };
const device = ref<keyof typeof deviceIcons>('desktop');
const stage = ref<HTMLElement>();
const { width: stageWidth, height: stageHeight } = useElementSize(stage);
const width = computed(() => ({ desktop: Math.max(1360, stageWidth.value), tablet: 820, phone: 390 })[device.value]);
const scale = computed(() => stageWidth.value ? Math.min(1, stageWidth.value / width.value) : 1);
</script>

<style scoped>
/* Not "editor": scoped styles also reach the root of the panels, and one has that class */
.site-editor { position:fixed; inset:0; display:flex; flex-direction:column; overflow:hidden }
header { flex:none; display:flex; align-items:center; gap:12px; min-height:56px; padding:8px 14px; background:rgb(var(--surface)); border-bottom:1px solid rgb(var(--line)) }
h1 { font-size:15px; font-weight:600; margin-inline-end:auto }
.group { display:flex }
header .btn-ghost { padding:8px; font-size:18px }
.devices [aria-pressed=true] { background:rgb(var(--free)/.16); color:rgb(var(--free)) }
.status { font-size:12px; color:rgb(var(--ink-2)) }
.work { flex:1; min-height:0; display:grid; grid-template-columns:230px minmax(0,1fr) 370px }
aside { overflow-y:auto; background:rgb(var(--surface)); padding:14px 10px }
.layers { border-inline-end:1px solid rgb(var(--line)) }
.inspector { border-inline-start:1px solid rgb(var(--line)); padding:18px; font-size:14px }
.layers h2 { margin:20px 10px 6px; font-size:12px; font-weight:600; color:rgb(var(--ink-2)) }
.inspector > h2 { display:flex; align-items:center; gap:9px; font-size:16px; font-weight:600; margin-bottom:12px }
.layer { width:100%; display:flex; align-items:center; gap:10px; padding:8px 10px; border-radius:8px; font-size:14px; text-align:start }
.layer span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.layer:hover { background:rgb(var(--hover)) }
.layer[aria-pressed=true] { background:rgb(var(--free)/.16) }
.layer.off { color:rgb(var(--ink-2)) }
.stage { min-width:0; overflow:hidden; background:rgb(var(--bg)) }
.sheet { margin-inline:auto; overflow:hidden }
iframe { display:block; border:0; transform-origin:0 0; background:rgb(var(--bg)) }
[dir=rtl] iframe { transform-origin:100% 0 }
.row { display:flex; justify-content:space-between; align-items:center; gap:12px; padding:10px 0 }
.note { margin-bottom:14px; padding:10px 12px; border-radius:9px; font-size:13px; background:rgb(var(--raised)); color:rgb(var(--ink-2)) }
.warn { color:rgb(var(--leech)) }
/* Keep save/import feedback clear of the controls in the inspector. */
@media(min-width:1101px) {
  .site-editor :deep(.toasts) { inset-inline-end:390px }
}
@media(min-width:761px) and (max-width:1100px) {
  .site-editor :deep(.toasts) { inset-inline-end:316px }
}
/* The panels were drawn for a full page: one column here */
.inspector :deep(.md\:grid) { display:block }
.inspector :deep(.md\:grid > div + div) { margin-top:12px }
.inspector :deep(.sm\:grid-cols-2:not(.sm\:grid-cols-3)) { grid-template-columns:minmax(0,1fr) }
@media(max-width:1100px) { .work { grid-template-columns:180px minmax(0,1fr) 300px } .status { display:none } }
@media(max-width:800px) {
  header { flex-wrap:wrap; gap:6px }
  .work { grid-template:52% minmax(0,1fr) / minmax(0,2fr) minmax(0,3fr) }
  .stage { grid-area:1/1/2/3 }
}
</style>
