<template>
  <div :data-design="home.design" class="canvas min-h-screen bg-bg-primary text-text-primary" :class="{ dragging }">
    <ShellFrame :home="home" :branding="branding ?? null" preview>
      <template #transfer>
        <ShellTransferMeter v-if="user" preview class="hidden sm:flex" :uploaded="user.uploaded" :downloaded="user.downloaded" :freeleech="false" />
      </template>
      <template #account><div data-edit="account"><ShellUserMenu :summary="summary" /></div></template>
      <div class="flex-1 w-full showcase-page pb-20">
        <HomeDashboard :home="home" preview>
          <template #shoutbox><Shoutbox embedded /></template>
        </HomeDashboard>
      </div>
    </ShellFrame>

    <div class="overlay">
      <div v-if="hoverBox && hover !== selected && !dragging" class="frame hovered" :style="place(hoverBox)" />
      <template v-if="selectedBox">
        <div class="frame" :style="place(selectedBox)" />
        <div v-if="name && !dragging" class="tools" :style="toolsPlace" role="toolbar" :aria-label="name">
          <span data-grip class="grip" :title="t('appearance.editor.drag')"><Icon name="ph:dots-six-vertical-bold" />{{ name }}</span>
          <template v-if="block">
            <button v-for="step in ([-1, 1] as const)" :key="step" type="button" :aria-label="t(step === 1 ? 'appearance.home.later' : 'appearance.home.earlier')"
              :title="t(step === 1 ? 'appearance.home.later' : 'appearance.home.earlier')" @click="send({ type: 'step', key: selected, step })">
              <Icon :name="step === 1 ? 'ph:arrow-down' : 'ph:arrow-up'" />
            </button>
            <button v-if="!FULL_WIDTH_BLOCKS.includes(block.id)" type="button" :title="t(block.half ? 'appearance.layout.full' : 'appearance.layout.half')"
              :aria-label="t(block.half ? 'appearance.layout.full' : 'appearance.layout.half')" @click="send({ type: 'width', key: selected })">
              <Icon :name="block.half ? 'ph:arrows-horizontal' : 'ph:columns'" />
            </button>
          </template>
          <button type="button" :aria-label="t('appearance.editor.hide')" :title="t('appearance.editor.hide')" @click="send({ type: 'hide', key: selected })">
            <Icon name="ph:eye-slash" />
          </button>
        </div>
      </template>
      <div v-if="dragging && drop" class="line" :style="place(drop.line)" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useEventListener, useRafFn } from '@vueuse/core';
import { homeSettingsKey, type HomeBranding } from '~/utils/home';
import { keyId, onFrameMessage, type CanvasMessage, type EditorMessage } from '~/utils/siteEditor';
import { FULL_WIDTH_BLOCKS, homeSections } from '~~/shared/utils/appearance';

definePageMeta({ layout: false, middleware: 'admin' });

const { t } = useI18n();
const { user } = useUserSession();
const { blockLabel } = useHomeBlocks();
const { data: branding } = await useSharedFetch<HomeBranding>('/api/branding');
const summary = await useAccountSummary();
const appearance = useAppearance();
const home = computed(() => appearance.value.home);
provide(homeSettingsKey, home);
const { groups } = useSiteMenu(() => branding.value, true);

// ---- The editor around this page
const selected = ref('');
function send(message: CanvasMessage) {
  if (window.parent !== window) window.parent.postMessage(message, location.origin);
}
/** Block to scroll to, once it is on the page: a new one loads its data first */
let reveal = '';
onFrameMessage<EditorMessage>(() => window.parent, async (message) => {
  if (message.type !== 'state') return;
  appearance.value = message.appearance;
  selected.value = message.selected;
  await nextTick(); // Drawn at its new place first
  if (message.reveal) reveal = selected.value;
});
onMounted(() => send({ type: 'ready' }));

const block = computed(() => homeSections(home.value).find((row) => row.id === keyId(selected.value, 'block')));
const name = computed(() => {
  if (block.value) return blockLabel(block.value.id);
  const id = keyId(selected.value, 'nav');
  return id && groups.value.flatMap((group) => group.items).find((item) => item.id === id)?.text;
});

// ---- Outlines, measured each frame: the page moves under them
type Box = { left: number; top: number; width: number; height: number };
const place = (box: Box) => ({ left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' });
const hover = ref('');
const hoverBox = ref<Box>();
const selectedBox = ref<Box>();
const toolsPlace = computed(() => {
  const box = selectedBox.value!;
  const side = box.top + box.height > 60 && box.top < 104 && keyId(selected.value, 'block');
  return {
    top: (side ? Math.max(box.top + 8, 64) : keyId(selected.value, 'nav') ? box.top + box.height + 4 : box.top - 40) + 'px',
    left: Math.min(Math.max(box.left + (side ? 8 : 0), 4), innerWidth - 260) + 'px',
  };
});
function find(key: string) {
  if (!key) return;
  // The menu can be on the page twice (side and top): keep the one in view
  return [...document.querySelectorAll<HTMLElement>(`[data-edit="${CSS.escape(key)}"]`)]
    .find((element) => element.getBoundingClientRect().width > 0 && getComputedStyle(element).visibility !== 'hidden');
}
function measure(key: string): Box | undefined {
  const rect = find(key)?.getBoundingClientRect();
  return rect && { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}
let shown = '';
useRafFn(() => {
  if (reveal !== selected.value) reveal = '';
  const target = reveal && find(reveal);
  if (target) {
    // Not scrollIntoView: it would scroll the editor around the frame too
    const rect = target.getBoundingClientRect();
    scrollBy({ top: rect.top - Math.max(110, (innerHeight - rect.height) / 2), behavior: 'smooth' });
    reveal = '';
  }
  hoverBox.value = measure(hover.value);
  selectedBox.value = measure(selected.value);
  if (dragging.value) {
    if (pointer.y < 70) scrollBy(0, -14);
    else if (pointer.y > innerHeight - 50) scrollBy(0, 14);
    aim();
  }
  const blocks = [...document.querySelectorAll<HTMLElement>('[data-edit^="block:"]')].map((element) => keyId(element.dataset.edit!, 'block'));
  if (blocks.join() !== shown) {
    shown = blocks.join();
    send({ type: 'shown', blocks });
  }
});

// ---- Select and drag. Nothing on the page itself reacts: it is a picture
const dragging = ref('');
const drop = ref<{ target: string; after: boolean; line: Box }>();
const pointer = { x: 0, y: 0 };
let start: { key: string; x: number; y: number } | undefined;
let dragged = false;

const keyAt = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>('[data-edit]')?.dataset.edit ?? '' : '';
const inTools = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest('.tools'));
/** Opening the menu on a phone or unfolding a group is needed to reach the entries */
const unfolds = (target: EventTarget | null) => target instanceof Element
  && Boolean(target.closest('[aria-controls=preview-sidebar],[data-edit=menu] button'));

function aim() {
  const kind = dragging.value.split(':')[0] + ':';
  const over = document.elementsFromPoint(pointer.x, pointer.y).map(keyAt).find((key) => key.startsWith(kind));
  if (!over) return; // Between two blocks: keep the last place
  const element = find(over);
  if (over === dragging.value || !element) { drop.value = undefined; return; }
  const box = measure(over)!;
  const across = element.classList.contains('half') || element.matches('.top-menu > *');
  const rtl = document.documentElement.dir === 'rtl';
  const past = across ? pointer.x > box.left + box.width / 2 : pointer.y > box.top + box.height / 2;
  drop.value = {
    target: over,
    after: across && rtl ? !past : past,
    line: across
      ? { left: box.left + (past ? box.width : 0) - 2, top: box.top, width: 4, height: box.height }
      : { left: box.left, top: box.top + (past ? box.height : 0) - 2, width: box.width, height: 4 },
  };
}
function stop() {
  start = undefined;
  dragging.value = '';
  drop.value = undefined;
}

const capture = { capture: true };
if (import.meta.client) {
  useEventListener(document, 'pointerdown', (event) => {
    dragged = false;
    const grip = event.target instanceof Element && event.target.closest('[data-grip]');
    if (event.button || (inTools(event.target) && !grip)) return;
    // A finger scrolls the page: it drags by the handle only
    if (!grip && event.pointerType !== 'mouse') return;
    const key = grip ? selected.value : keyAt(event.target);
    if (keyId(key, 'block') || keyId(key, 'nav')) start = { key, x: event.clientX, y: event.clientY };
  }, capture);
  useEventListener(document, 'pointermove', (event) => {
    Object.assign(pointer, { x: event.clientX, y: event.clientY });
    if (!start) { if (!inTools(event.target)) hover.value = keyAt(event.target); return; }
    if (!dragging.value && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) {
      dragging.value = start.key;
      dragged = true;
      document.documentElement.setPointerCapture(event.pointerId);
    }
  }, capture);
  useEventListener(document, 'pointerup', () => {
    if (dragging.value && drop.value) send({ type: 'move', key: dragging.value, target: drop.value.target, after: drop.value.after });
    stop();
  }, capture);
  useEventListener(document, 'pointercancel', stop, capture);
  useEventListener(document.documentElement, 'pointerleave', () => { hover.value = ''; });
  useEventListener(document, 'click', (event) => {
    if (inTools(event.target) || (unfolds(event.target) && !dragged)) return;
    // The account menu opens for real, to check its entries
    if (!dragged && event.target instanceof Element && event.target.closest('[data-edit=bar] [aria-haspopup=menu]')) return send({ type: 'select', key: 'account' });
    event.preventDefault();
    event.stopPropagation();
    if (!dragged) send({ type: 'select', key: keyAt(event.target) || 'style' });
    dragged = false;
  }, capture);
  // No focus, no typing and no native drag inside the page
  useEventListener(document, 'mousedown', (event) => { if (!inTools(event.target)) event.preventDefault(); }, capture);
  useEventListener(document, ['dragstart', 'submit'], (event: Event) => event.preventDefault(), capture);
  useEventListener(document, 'keydown', (event) => {
    if (inTools(event.target) && event.key !== 'Escape' && !event.metaKey && !event.ctrlKey) return;
    if (event.key === 'Escape') { if (dragging.value) stop(); else send({ type: 'select', key: 'style' }); }
    else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') send({ type: 'history', step: event.shiftKey ? 1 : -1 });
    else if (event.key === 'Tab' || event.metaKey || event.ctrlKey || /^(Page|Arrow|Home|End)/.test(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
  }, capture);
}
</script>

<style scoped>
.canvas { user-select:none; cursor:default }
.canvas :deep(:is(a,button,input,textarea,[data-edit])) { cursor:default }
.canvas.dragging,.canvas.dragging :deep(*) { cursor:grabbing !important }
.overlay { position:fixed; inset:0; z-index:80; pointer-events:none; --pick:#3b9dff }
.frame { position:fixed; border:2px solid var(--pick); border-radius:4px }
.frame.hovered { border-width:1px; background:rgb(59 157 255/.07) }
.line { position:fixed; background:var(--pick); border-radius:4px; box-shadow:0 0 0 3px rgb(59 157 255/.3) }
.tools { position:fixed; display:flex; align-items:center; pointer-events:auto; height:34px; border-radius:9px; overflow:hidden; color:white; background:#1769bd; font:500 13px/1 system-ui,sans-serif; box-shadow:0 4px 16px #0006 }
.tools > * { height:100%; display:flex; align-items:center; gap:6px; padding:0 10px }
.tools button:is(:hover,:focus-visible) { background:#ffffff2e }
.tools button { font-size:16px; cursor:pointer !important }
.grip { cursor:grab; touch-action:none; white-space:nowrap }
</style>
