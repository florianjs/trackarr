<template>
  <div class="space-y-2">
    <div class="flex items-center justify-between ms-1">
      <div class="flex items-center gap-3">
        <label :for="id" class="text-xs font-medium text-text-muted">{{ label }}</label>
        <div class="flex items-center border border-border rounded-sm overflow-hidden" :title="t('markdown.syntaxHint')">
          <button
            v-for="option in SYNTAXES"
            :key="option.value"
            type="button"
            class="px-1.5 py-0.5 text-[10px] font-bold transition-colors disabled:cursor-not-allowed"
            :class="syntax === option.value ? 'bg-white/10 text-white' : 'text-text-muted hover:text-white disabled:opacity-40'"
            :aria-pressed="syntax === option.value"
            :disabled="option.value === 'markdown' && usesBbcode"
            :data-testid="`description-syntax-${option.value}`"
            @click="chosen = option.value"
          >
            {{ option.label }}
          </button>
        </div>
      </div>
      <button
        type="button"
        class="text-xs font-medium transition-colors"
        :class="isPreview ? 'text-white' : 'text-text-muted hover:text-white'"
        @click="isPreview = !isPreview"
      >
        {{ isPreview ? t('common.edit') : t('markdown.preview') }}
      </button>
    </div>

    <div v-if="!isPreview" class="space-y-0">
      <!-- Toolbar. The emoji panel is placed against it, not against its button:
           on a wrapped row the button sits at the start and the panel would open
           under the sidebar -->
      <div class="relative flex flex-wrap items-center gap-1 p-1 bg-bg-tertiary border border-border rounded-t-sm border-b-0">
        <template v-for="(group, index) in groups" :key="index">
          <div v-if="index > 0" class="w-px h-3 bg-border mx-1"></div>
          <button
            v-for="button in group"
            :key="button.action"
            type="button"
            class="toolbar-btn"
            :title="t(button.label)"
            :aria-label="t(button.label)"
            @click="apply(button.action)"
          >
            <Icon :name="button.icon" />
          </button>
        </template>

        <div class="w-px h-3 bg-border mx-1"></div>
        <select
          v-if="!noHtml"
          class="toolbar-select"
          :title="t('markdown.textSize')"
          :aria-label="t('markdown.textSize')"
          @change="applySize"
        >
          <option value="">{{ t('markdown.textSize') }}</option>
          <option v-for="size in 7" :key="size" :value="size">{{ size }}</option>
        </select>
        <input
          v-if="!noHtml"
          type="color"
          class="w-6 h-6 rounded cursor-pointer bg-transparent border-0 p-0"
          :title="t('editor.textColor')"
          :aria-label="t('editor.textColor')"
          @change="applyColor"
        />

        <div ref="emojiRef">
          <button
            type="button"
            class="toolbar-btn"
            :title="t('markdown.emoji')"
            :aria-label="t('markdown.emoji')"
            :aria-expanded="emojiOpen"
            @click="emojiOpen = !emojiOpen"
          >
            <Icon name="ph:smiley-bold" />
          </button>
          <div
            v-if="emojiOpen"
            class="absolute z-20 top-full mt-1 end-0 w-64 p-2 grid grid-cols-8 gap-0.5 bg-bg-secondary border border-border rounded shadow-lg"
            data-testid="description-emojis"
          >
            <button
              v-for="emoji in DESCRIPTION_EMOJIS"
              :key="emoji"
              type="button"
              class="w-7 h-7 flex items-center justify-center rounded-sm text-base hover:bg-white/10"
              @click="insertEmoji(emoji)"
            >
              {{ emoji }}
            </button>
          </div>
        </div>
      </div>
      <textarea
        :id="id"
        ref="textareaRef"
        v-model="model"
        :rows="rows"
        :maxlength="maxlength"
        class="input w-full !py-2 text-xs font-medium resize-none rounded-t-none"
        :class="{ 'forum-editor-input': forumPreview }"
        :placeholder="placeholder"
      ></textarea>
    </div>

    <div v-else class="input w-full min-h-[158px] !py-3 text-xs overflow-y-auto bg-bg-primary/50">
      <div
        v-if="model"
        class="description-preview"
        :class="{ 'forum-prose': forumPreview }"
        data-testid="description-preview"
        v-html="rendered"
      ></div>
      <div v-else class="text-text-muted italic text-xs">
        {{ t('markdown.nothingToPreview') }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onClickOutside } from '@vueuse/core';
import { forumUsesBbcode, looksLikeBbcode } from '~~/shared/utils/bbcode';
import {
  DESCRIPTION_EMOJIS,
  applyToolbarAction,
  insertAtCursor,
  type DescriptionSyntax,
  type Edit,
  type ToolbarAction,
  type ToolbarPlaceholders,
} from '~/utils/descriptionToolbar';

/** Description of a torrent: Markdown or BBCode source, with a toolbar and a preview */
const model = defineModel<string>({ required: true });

const { t } = useI18n();
const id = useId();
const props = withDefaults(defineProps<{
  label?: string
  placeholder?: string
  rows?: number
  maxlength?: number
  forumPreview?: boolean
}>(), {
  label: undefined,
  placeholder: undefined,
  rows: 6,
  maxlength: 50000,
  forumPreview: false,
});
const label = computed(() => props.label ?? t('markdown.description'));
const placeholder = computed(() => props.placeholder ?? t('markdown.descriptionPlaceholder'));
const rows = computed(() => props.rows);
const maxlength = computed(() => props.maxlength);

const SYNTAXES: { value: DescriptionSyntax; label: string }[] = [
  { value: 'markdown', label: 'Markdown' },
  { value: 'bbcode', label: 'BBCode' },
];

interface ToolbarButton {
  action: ToolbarAction;
  icon: string;
  label: string;
}

const GROUPS: ToolbarButton[][] = [
  [
    { action: 'bold', icon: 'ph:text-b-bold', label: 'markdown.bold' },
    { action: 'italic', icon: 'ph:text-italic-bold', label: 'markdown.italic' },
    { action: 'underline', icon: 'ph:text-underline-bold', label: 'markdown.underline' },
    { action: 'strike', icon: 'ph:text-strikethrough-bold', label: 'editor.strikethrough' },
  ],
  [
    { action: 'alignLeft', icon: 'ph:text-align-left-bold', label: 'markdown.alignLeft' },
    { action: 'alignCenter', icon: 'ph:text-align-center-bold', label: 'markdown.alignCenter' },
    { action: 'alignRight', icon: 'ph:text-align-right-bold', label: 'markdown.alignRight' },
    { action: 'alignJustify', icon: 'ph:text-align-justify-bold', label: 'markdown.alignJustify' },
  ],
  [
    { action: 'link', icon: 'ph:link-bold', label: 'markdown.link' },
    { action: 'image', icon: 'ph:image-bold', label: 'markdown.image' },
  ],
  [
    { action: 'list', icon: 'ph:list-bullets-bold', label: 'markdown.list' },
    { action: 'quote', icon: 'ph:quotes-bold', label: 'markdown.quote' },
    { action: 'code', icon: 'ph:code-bold', label: 'markdown.code' },
    { action: 'spoiler', icon: 'ph:eye-slash-bold', label: 'markdown.spoiler' },
    { action: 'hr', icon: 'ph:minus-bold', label: 'editor.horizontalRule' },
  ],
];

// A description holding BBCode tags is rendered as BBCode as a whole
// (app/utils/markdown.ts): the buttons follow, whatever was chosen
const chosen = ref<DescriptionSyntax>('markdown');
const usesBbcode = computed(() => (props.forumPreview ? forumUsesBbcode : looksLikeBbcode)(model.value ?? ''));
const syntax = computed<DescriptionSyntax>(() => (usesBbcode.value ? 'bbcode' : chosen.value));

// In Markdown these insert HTML tags, which the forum shows as text
const HTML_ACTIONS: ToolbarAction[] = ['underline', 'alignLeft', 'alignCenter', 'alignRight', 'alignJustify', 'spoiler'];
const noHtml = computed(() => props.forumPreview && syntax.value === 'markdown');
const groups = computed(() => noHtml.value
  ? GROUPS.map(group => group.filter(button => !HTML_ACTIONS.includes(button.action))).filter(group => group.length)
  : GROUPS);

const placeholders = computed<ToolbarPlaceholders>(() => ({
  bold: t('markdown.placeholders.bold'),
  italic: t('markdown.placeholders.italic'),
  underline: t('markdown.placeholders.underline'),
  strike: t('markdown.placeholders.strike'),
  link: t('markdown.placeholders.link'),
  image: t('markdown.placeholders.image'),
  list: t('markdown.placeholders.list'),
  quote: t('markdown.placeholders.quote'),
  code: t('markdown.placeholders.code'),
  spoiler: t('markdown.placeholders.spoiler'),
  text: t('markdown.placeholders.text'),
}));

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const isPreview = ref(false);

// Links and images to other sites: admin setting (Security tab)
const descriptionPolicy = props.forumPreview ? useForumDescriptionPolicy() : useDescriptionPolicy();
const render = props.forumPreview ? renderForumDescription : renderDescription;
const rendered = computed(() => render(model.value ?? '', descriptionPolicy.value));

function commit(edit: Edit) {
  // Programmatic toolbar insertions are not constrained by the textarea.
  if (edit.text.length > maxlength.value) return;
  model.value = edit.text;
  nextTick(() => {
    const el = textareaRef.value;
    if (!el) return;
    el.focus();
    el.setSelectionRange(edit.selectionStart, edit.selectionEnd);
  });
}

function apply(action: ToolbarAction, value?: string | number) {
  const el = textareaRef.value;
  if (!el) return;
  // el.value, not the model: a stored description can hold \r\n line breaks,
  // which the textarea counts as one character
  commit(applyToolbarAction(el.value, el.selectionStart, el.selectionEnd, action, syntax.value, placeholders.value, value));
}

function applySize(event: Event) {
  const select = event.target as HTMLSelectElement;
  if (select.value) apply('size', Number(select.value));
  select.value = '';
}

function applyColor(event: Event) {
  apply('color', (event.target as HTMLInputElement).value);
}

const emojiRef = ref<HTMLElement | null>(null);
const emojiOpen = ref(false);
onClickOutside(emojiRef, () => {
  emojiOpen.value = false;
});

function insertEmoji(emoji: string) {
  emojiOpen.value = false;
  const el = textareaRef.value;
  if (!el) return;
  commit(insertAtCursor(el.value, el.selectionStart, el.selectionEnd, emoji));
}

/** Back to the editing view (the modal was reset or reopened) */
function showEditor() {
  isPreview.value = false;
  emojiOpen.value = false;
}

function focus() {
  showEditor();
  nextTick(() => textareaRef.value?.focus());
}

defineExpose({ showEditor, focus });
</script>

<style scoped>
/* Keep the textarea flush with the toolbar inside the member layout. */
textarea.forum-editor-input {
  border-start-start-radius: 0;
  border-start-end-radius: 0;
}

.toolbar-btn {
  @apply w-7 h-7 flex items-center justify-center rounded-sm text-text-muted hover:text-white hover:bg-white/5 transition-all;
}

.toolbar-btn :deep(svg) {
  @apply w-3.5 h-3.5;
}

.toolbar-select {
  @apply h-6 px-1 rounded-sm bg-transparent border border-border text-[10px] font-bold text-text-muted hover:text-white cursor-pointer;
}

.description-preview:not(.forum-prose) :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: 2px;
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.description-preview:not(.forum-prose) :deep(p) {
  margin-bottom: 0.75rem;
}

.description-preview:not(.forum-prose) :deep(p:last-child) {
  margin-bottom: 0;
}

.description-preview:not(.forum-prose) :deep(a) {
  color: #fff;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.description-preview:not(.forum-prose) :deep(ul),
.description-preview:not(.forum-prose) :deep(ol) {
  margin-bottom: 0.75rem;
  padding-inline-start: 1.25rem;
}

.description-preview:not(.forum-prose) :deep(li) {
  margin-bottom: 0.25rem;
}
@media (pointer: coarse) {
  .toolbar-btn { min-width: 36px; min-height: 36px; }
}
</style>
