<template>
  <div class="board">
    <header class="ocean">
      <h1>{{ t('plugins.rescue') }}</h1>
      <p>{{ t('plugins.rescueHint') }}</p>
    </header>
    <div class="columns" :class="{ single: !guide && !guideError }">
      <PluginGuide v-if="guide" :article="guide" rescue :preview="preview" :language="language" />
      <p v-else-if="guideError" class="card p-5" role="alert">
        {{ t('plugins.blockFailed') }} <button class="underline" @click="emit('reloadGuide')">{{ t('common.refresh') }}</button>
      </p>
      <section class="card calls" :aria-busy="pending">
        <header class="top">
          <h2>{{ t('rarity.calls') }} <span v-if="!failure && !pending">{{ calls.length }}</span></h2>
          <button v-if="!preview && !failure" class="btn btn-ghost" :disabled="pending" :aria-label="t('common.refresh')" @click="emit('refresh')">
            <Icon name="ph:arrows-clockwise" :class="{ 'animate-spin': pending }" />
          </button>
        </header>
        <div v-if="failure" class="empty" role="alert">
          <Icon name="ph:warning-circle" />{{ t(failure === 'denied' ? 'plugins.denied' : 'plugins.blockFailed') }}
          <button v-if="!preview" class="btn btn-secondary" @click="emit('refresh')">{{ t('common.refresh') }}</button>
        </div>
        <ul v-else-if="calls.length">
          <li v-for="row in calls" :key="row.hash">
            <component :is="preview ? 'div' : NuxtLink" :prefetch="preview ? undefined : false" :to="preview ? undefined : '/torrents/' + row.hash" class="release">
              <span class="symbol"><Icon :name="row.mine ? 'ph:upload-simple' : 'ph:lifebuoy'" /></span>
              <span class="name"><bdi>{{ row.name }}</bdi>
                <small><bdi>{{ formatSize(row.size) }}</bdi><strong v-if="row.mine">{{ t('plugins.mine') }}</strong></small>
              </span>
              <Icon v-if="!preview" name="ph:arrow-up-right" />
            </component>
          </li>
        </ul>
        <p v-else class="empty" role="status"><Icon name="ph:waves" />{{ t(pending ? 'common.loading' : 'plugins.noCalls') }}</p>
        <p v-if="!guide" class="tip">{{ t('monitor.seed') }}</p>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { NuxtLink } from '#components';
import { formatSize } from '~/utils/format';
import type { Article, RescueCall } from '~~/shared/utils/guides';
defineProps<{
  guide?: Article | null; guideError?: boolean; language?: string; calls: RescueCall[];
  failure?: 'denied' | 'unavailable'; pending?: boolean; preview?: boolean;
}>();
const emit = defineEmits<{ refresh: []; reloadGuide: [] }>();
const { t } = useI18n();
</script>

<style scoped>
.board { container-type:inline-size; min-width:0 }
.ocean { padding:clamp(24px,5cqi,64px); border-radius:var(--room-radius,16px); color:white; background:linear-gradient(var(--shade,90deg),#031522ed,#02192899 46%,transparent 86%),url('/scenes/abyss.webp') 72% 24% / cover; margin-bottom:1.25rem }
.ocean:dir(rtl) { --shade:270deg }
.ocean h1 { font:600 clamp(28px,4.2cqi,54px)/1.1 'Space Grotesk',sans-serif; letter-spacing:-.045em; max-width:65%; overflow-wrap:anywhere }
.ocean p { max-width:min(47ch,58%); margin-top:.85rem; color:#e4f6fb; line-height:1.55 }
.columns { display:grid; grid-template-columns:minmax(0, .85fr) minmax(0,1.55fr); gap:1.25rem; align-items:start }
.columns.single { grid-template-columns:1fr }
.calls { min-width:0 }
.top,.release,.name small { display:flex; align-items:center; gap:.9rem }
.top { justify-content:space-between; padding:1rem 1.4rem; min-height:70px }
.top h2 { font-size:1.12rem; font-weight:600 }
.top span { font-size:.95rem; padding-inline:.5em; color:var(--site-tone) }
.release,.tip { border-top:1px solid rgb(var(--line)); padding:1rem 1.4rem }
a.release:hover { background:rgb(var(--raised)) }
.symbol { display:grid; place-items:center; flex:none; width:2.6rem; height:2.6rem; border-radius:50%; font-size:1.3rem; color:var(--site-tone); background:color-mix(in srgb,var(--site-tone) 10%,transparent) }
.name { flex:1; min-width:0; overflow-wrap:anywhere; font-weight:500 }
.name small,.tip,.empty { color:rgb(var(--ink-2)); font-weight:400; font-size:.88rem }
.name small { flex-wrap:wrap; gap:.2rem .8rem; margin-top:.2rem }
.name strong { color:var(--site-tone); font-weight:500 }
.empty { display:grid; justify-items:center; padding:2.5rem 1rem; gap:1rem; text-align:center }
.empty :deep(svg),.empty :deep(.iconify) { font-size:2rem }
@container (max-width:740px) {
  .columns { grid-template-columns:1fr }
  .ocean { background-position:80% center; padding-top:100px; box-shadow:inset 0 -160px 85px -60px #031522 }
  .ocean h1,.ocean p { max-width:none }
  .release,.top { padding:1rem }
}
</style>
