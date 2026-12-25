<template>
  <div class="relative">
    <ul v-if="names.length" :id="id" role="listbox" :aria-label="t('mentions.suggestions')"
      class="absolute bottom-1 start-0 z-30 w-56 max-w-full max-h-60 overflow-y-auto card py-1 shadow-lg shadow-scrim/10">
      <li v-for="(name, i) in names" :id="`${id}-${i}`" :key="name" role="option" :aria-selected="i === index"
        class="px-3 py-1.5 text-sm cursor-pointer truncate" :class="{ 'bg-bg-hover': i === index }" dir="ltr"
        @mousedown.prevent="choose(name)" @mousemove="index = i">@{{ name }}</li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { useEventListener, watchDebounced } from '@vueuse/core';
import { MENTION_ALL, mentionAt } from '~~/shared/utils/mentions';

/** Names to finish what is typed after "@". Place it just above the field. */
const props = defineProps<{ field?: HTMLTextAreaElement | null; all?: boolean }>();
const text = defineModel<string>({ required: true });
const { t } = useI18n();
const notifications = useNotificationStore();
const id = useId();
const names = ref<string[]>([]);
const index = ref(0);
const typed = ref('');
const field = computed(() => props.field ?? undefined);

function close() {
  typed.value = '';
  names.value = [];
}
function read() {
  const el = field.value;
  typed.value = (el && el.selectionStart === el.selectionEnd && mentionAt(el.value, el.selectionStart)?.query) || '';
  // Until the answer for the new letters arrives, keep only the names that still match
  names.value = typed.value ? names.value.filter((name) => name.toLowerCase().startsWith(typed.value.toLowerCase())) : [];
  index.value = 0;
}
watchDebounced(typed, async (query) => {
  if (!query) return;
  const found = await $fetch<string[]>('/api/mentions/suggest', { query: { q: query } }).catch(() => []);
  if (typed.value !== query) return; // Another letter meanwhile
  names.value = props.all && MENTION_ALL.startsWith(query.toLowerCase()) ? [MENTION_ALL, ...found] : found;
  index.value = 0;
}, { debounce: 200 });

async function choose(name: string) {
  const el = field.value;
  const at = el && mentionAt(el.value, el.selectionStart);
  close();
  if (!el || !at) return;
  const caret = at.start + name.length + 2;
  const next = `${el.value.slice(0, at.start)}@${name} ${el.value.slice(el.selectionStart).replace(/^ /, '')}`;
  if (el.maxLength > 0 && next.length > el.maxLength) {
    notifications.warning(t('mentions.tooLong'));
    return;
  }
  text.value = next;
  await nextTick();
  el.focus();
  el.setSelectionRange(caret, caret);
}

useEventListener(field, ['input', 'click'], read);
useEventListener(field, 'blur', close);
// Before the field's own keys: Enter picks a name instead of sending the message
useEventListener(field, 'keydown', (event: KeyboardEvent) => {
  if (!names.value.length || event.isComposing) return;
  const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (move) index.value = (index.value + move + names.value.length) % names.value.length;
  else if (event.key === 'Enter' || event.key === 'Tab') void choose(names.value[index.value]!);
  else if (event.key === 'Escape') close();
  else return;
  event.preventDefault();
  event.stopImmediatePropagation();
}, { capture: true });
watchEffect(() => {
  const el = field.value;
  if (!el) return;
  el.setAttribute('aria-autocomplete', 'list');
  if (names.value.length) {
    el.setAttribute('aria-controls', id);
    el.setAttribute('aria-activedescendant', `${id}-${index.value}`);
  } else {
    el.removeAttribute('aria-controls');
    el.removeAttribute('aria-activedescendant');
  }
});
</script>
