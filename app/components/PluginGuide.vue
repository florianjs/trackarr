<template>
  <article class="card article" :data-guide="rescue ? 'rescue' : 'home'">
    <div class="eyebrow"><Icon :name="rescue ? 'ph:book-open-text-duotone' : 'ph:newspaper-duotone'" />
      {{ t(rescue ? 'plugins.guide' : 'plugins.news') }}
    </div>
    <div :lang="text.lang" :dir="text.lang === 'ar' ? 'rtl' : 'ltr'">
      <h2 v-if="text.title">{{ text.title }}</h2>
      <!-- Published content passes through cleanGuides on write and read. Drafts are sanitized in the editor. -->
      <div class="body" :inert="preview" v-html="text.body" />
    </div>
  </article>
</template>

<script setup lang="ts">
import { localArticle, type Article } from '~~/shared/utils/guides';
const props = defineProps<{ article: Article; preview?: boolean; language?: string; rescue?: boolean }>();
const { t, locale } = useI18n();
const text = computed(() => localArticle(props.article, props.language ?? locale.value));
</script>

<style scoped>
.article { padding:clamp(20px,2.4vw,32px); overflow-wrap:anywhere; min-width:0 }
.eyebrow { color:var(--site-tone); display:flex; align-items:center; gap:.5rem; font-size:.875rem; font-weight:600; margin-bottom:1rem }
.eyebrow :deep(svg),.eyebrow :deep(.iconify) { font-size:1.35rem }
.article h2 { font:600 clamp(1.3rem,2vw,1.8rem)/1.18 'Space Grotesk',sans-serif; letter-spacing:-.03em; margin-bottom:1rem }
.body { font-size:.96rem; line-height:1.72; color:rgb(var(--ink-2)); max-width:76ch }
.body :deep(:is(p,ol,ul,blockquote,pre,hr)+*) { margin-top:.85rem }
.body :deep(:is(h1,h2,h3,h4,h5,h6,strong,b)) { font-weight:600; color:rgb(var(--ink)) }
.body :deep(:is(h1,h2,h3)) { font-size:1.15rem; margin-block:1rem .5rem }
.body :deep(ol),.body :deep(ul) { list-style:revert; padding-inline-start:1.3em }
.body :deep(li + li) { margin-top:.75rem }
.body :deep(li::marker) { color:var(--site-tone); font-weight:700 }
.body :deep(a) { text-decoration:underline; text-underline-offset:3px; color:var(--site-tone) }
.body :deep(blockquote) { border-inline-start:3px solid var(--site-tone); padding-inline-start:1rem }
.body :deep(pre) { overflow:auto; background:rgb(var(--raised)); border-radius:8px; padding:.75rem }
</style>
