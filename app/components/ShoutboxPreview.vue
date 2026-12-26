<template>
  <section class="chat-preview" :aria-label="t('shoutbox.title')">
    <header class="card flex gap-3 items-center py-3 px-4">
      <Icon name="ph:chats-circle-duotone" class="text-xl text-free" />
      <strong>{{ t('shoutbox.title') }}</strong>
      <span class="room"># cinema</span>
      <span class="ms-auto text-xs text-text-muted">{{ t('plugins.preview') }}</span>
    </header>
    <div class="card flex flex-col gap-5 p-4 overflow-auto">
      <article v-for="(row, i) in rows" :key="row.text" class="flex items-start gap-3 text-sm">
        <span class="avatar" :style="{ '--tone': row.color }" aria-hidden="true">{{ row.name[0] }}</span>
        <div>
          <strong>{{ row.name }}</strong> <span class="ms-2 text-xs text-text-muted">19:4{{ i }}</span>
          <p class="mt-1 text-text-secondary">{{ t(row.text) }}</p>
          <span v-if="i === 1" class="reaction" aria-hidden="true">🍿 3</span>
        </div>
      </article>
      <div class="mt-auto rounded-xl bg-bg-tertiary px-4 py-3 text-sm text-text-muted flex items-center justify-between">
        {{ t('shoutbox.placeholder', { channel: 'cinema' }) }} <Icon name="ph:paper-plane-tilt" />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
// Sample content only. No chat session, message fetches or moderation actions.
const { t } = useI18n();
const rows = [
  { name: 'Lou', color: '#6851cc', text: 'plugins.film' },
  { name: 'Sam', color: '#147563', text: 'plugins.scifi' },
  { name: 'Mika', color: '#ae475d', text: 'plugins.idea' },
];
</script>

<style scoped>
.chat-preview { display:grid; grid-template-rows:auto minmax(0,1fr); gap:10px; height:var(--chat-height,27rem) }
.room,.reaction { border-radius:12px; font-size:13px; padding:5px 10px; color:var(--site-tone); background:color-mix(in srgb,var(--site-tone) 10%,transparent) }
.avatar { flex:none; width:36px; height:36px; display:grid; place-items:center; background:var(--tone); color:white; border-radius:50%; font-weight:600 }
.reaction { display:inline-block; margin-top:6px; padding-block:2px }
</style>
