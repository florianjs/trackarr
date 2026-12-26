<template>
  <form class="editor border-t border-border p-5" @submit.prevent="submit">
    <fieldset class="min-w-0 space-y-4" :disabled="saving">
      <div class="flex flex-wrap gap-2">
        <button v-for="key in GUIDE_SLOTS" :key="key" type="button" class="btn"
          :class="key === slot ? 'btn-primary' : 'btn-secondary'" :aria-pressed="slot === key"
          @click="slot = key">{{ t(key === 'home' ? 'plugins.news' : 'plugins.rescue') }}</button>
      </div>
      <div class="flex gap-3 flex-wrap">
        <label class="flex-1 grid gap-1 text-sm">{{ t('appearance.texts.locale') }}
          <select v-model="language" class="input">
            <option v-for="code in APPEARANCE_LOCALES" :key="code" :value="code">
              {{ nameOf(code) }}{{ entries[slot].translations[code]?.body ? ' ✓' : '' }}
            </option>
          </select>
        </label>
        <label class="flex-1 grid gap-1 text-sm">{{ t('plugins.fallback') }}
          <select v-model="entries[slot].fallback" class="input">
            <option v-for="code in APPEARANCE_LOCALES" :key="code" :value="code">{{ nameOf(code) }}</option>
          </select>
        </label>
      </div>
      <label class="grid gap-1 text-sm">{{ t('plugins.title') }}
        <input v-model="title" class="input" maxlength="120" :dir="direction" />
      </label>
      <WysiwygEditor :key="slot + language" v-model="body" :dir="direction" links :max-length="12000" />
      <p class="text-sm text-text-secondary">{{ t('plugins.guideHelp') }}</p>
      <div class="flex flex-wrap gap-3">
        <button type="submit" class="btn btn-primary">{{ t(saving ? 'common.saving' : 'common.save') }}</button>
        <button v-if="title || body" class="btn btn-ghost" type="button" @click="clear">{{ t('common.remove') }} · {{ nameOf(language) }}</button>
      </div>
      <p v-if="warning" class="text-warning text-sm" role="alert">{{ warning }}</p>
    </fieldset>
    <div class="min-w-0 space-y-3">
      <p class="text-sm text-text-secondary">{{ t('plugins.preview') }} · {{ nameOf(preview?.fallback ?? language) }}</p>
      <RescueBoard v-if="slot === 'rescue'" preview :guide="preview" :calls="samples" />
      <PluginGuide v-else-if="preview" :article="preview" preview />
      <p v-else class="card p-6 text-text-secondary">{{ t('plugins.complete') }}</p>
    </div>
  </form>
</template>

<script setup lang="ts">
import DOMPurify from 'dompurify';
import { APPEARANCE_LOCALES } from '~~/shared/utils/appearance';
import { GUIDE_SLOTS, guidesSchema, type Article, type Guides, type GuideLocale, type GuideSlot } from '~~/shared/utils/guides';

const props = defineProps<{ initial?: Guides; saving: boolean }>();
const emit = defineEmits<{ submitGuide: [config: Guides] }>();
const { t, locale, locales } = useI18n();
const initialLanguage = APPEARANCE_LOCALES.find(code => code === locale.value) ?? 'en';
const nameOf = (code: string) => locales.value.find(item => item.code === code)?.name ?? code;
const slot = ref<GuideSlot>(props.initial?.rescue && !props.initial.home ? 'rescue' : 'home');
const language = ref<GuideLocale>(initialLanguage);
const direction = computed(() => language.value === 'ar' ? 'rtl' : 'ltr');
const warning = ref('');
const samples = [
  { hash: 'sample-1', name: 'Pelagic · 2160p', size: 7620000000, mine: true },
  { hash: 'sample-2', name: 'Aurora · FLAC', size: 342000000, mine: false },
];
function copy(value?: Article): Article {
  return value ? { fallback: value.fallback, translations: { ...value.translations } } : { fallback: initialLanguage, translations: {} };
}
const entries = ref({ home: copy(props.initial?.home), rescue: copy(props.initial?.rescue) });
function field(key: 'title' | 'body') {
  return computed({
    get: () => entries.value[slot.value].translations[language.value]?.[key] ?? '',
    set: (value: string) => {
      warning.value = '';
      const texts = entries.value[slot.value].translations;
      texts[language.value] = { body: '', ...texts[language.value], [key]: value };
    },
  });
}
const title = field('title');
const body = field('body');
function clear() {
  delete entries.value[slot.value].translations[language.value];
  warning.value = '';
}
function content(entry: Article) {
  const result = copy(entry);
  for (const code of APPEARANCE_LOCALES) {
    const text = result.translations[code];
    if (text && !text.title?.trim() && !text.body.replace(/<[^>]*>|&nbsp;/g, '').trim()) delete result.translations[code];
  }
  return result;
}
const preview = computed<Article | undefined>(() => {
  const entry = content(entries.value[slot.value]);
  const lang = entry.translations[language.value] ? language.value : entry.fallback;
  const text = entry.translations[lang];
  if (!text || !import.meta.client) return;
  const html = DOMPurify.sanitize(text.body, {
    ALLOWED_TAGS: ['p','br','strong','em','s','code','pre','blockquote','ul','ol','li','hr','h1','h2','h3','a','span'],
    ALLOWED_ATTR: [],
  });
  return { fallback: lang, translations: { [lang]: { title: text.title, body: html } } };
});
function submit() {
  const config: Guides = { id: 'guides' };
  for (const key of GUIDE_SLOTS) {
    const entry = content(entries.value[key]);
    if (!Object.keys(entry.translations).length) continue;
    if (!entry.translations[entry.fallback]?.body) {
      slot.value = key;
      language.value = entry.fallback;
      warning.value = t('plugins.guideHelp');
      return;
    }
    config[key] = entry;
  }
  const parsed = guidesSchema.safeParse(config);
  if (!parsed.success) {
    warning.value = t('plugins.complete');
    return;
  }
  emit('submitGuide', parsed.data);
}
</script>

<style scoped>
.editor { display:grid; gap:1.5rem; grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr)) }
</style>
