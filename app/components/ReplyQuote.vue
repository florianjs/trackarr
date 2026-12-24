<template>
  <!-- Plain text: interpolated, never rendered as HTML -->
  <component :is="to ? NuxtLink : 'button'" :to="to" :type="to ? undefined : 'button'" class="reply-quote" :aria-label="t('replies.view', { name: quote.author.username })">
    <Icon name="ph:arrow-bend-up-left" class="shrink-0 rtl:-scale-x-100" aria-hidden="true" />
    <strong>{{ quote.author.username }}</strong>
    <span :class="{ italic: quote.excerpt === null }">{{ quote.excerpt ?? t('shoutbox.deleted') }}</span>
  </component>
</template>

<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { Quote } from '~~/shared/utils/replies';
import { NuxtLink } from '#components';

defineProps<{ quote: Quote; to?: RouteLocationRaw }>();
const { t } = useI18n();
</script>

<style scoped>
.reply-quote { display:flex; align-items:center; gap:6px; max-width:100%; padding:3px 10px; border-inline-start:2px solid rgb(var(--free)/.6); border-radius:4px; background:rgb(var(--ink)/.05); color:rgb(var(--ink-2)); font-size:12px; text-align:start }
.reply-quote:hover { background:rgb(var(--hover)) }
strong { flex-shrink:0; max-width:min(160px,60%); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:600 }
span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
</style>
