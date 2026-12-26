<template>
  <div class="page" :inert="preview">
    <header :class="{ hero: page.scene }">
      <img v-if="page.scene" :src="`/scenes/${page.scene}.webp`" alt="" />
      <h1><bdi>{{ pageText(page.titles, page.fallback, language ?? locale) }}</bdi></h1>
    </header>
    <div class="layout">
      <section v-for="row in visible" :key="row.id" :data-instance="row.id"
        :class="[{ half: row.half }, row.screens]" class="slot">
        <NuxtErrorBoundary>
          <p v-if="view.failed.includes(row.id)" class="card p-5" role="alert">
            {{ preview ? title(row) || row.type : '' }} {{ t('plugins.blockFailed') }}
            <button v-if="!preview" class="underline" @click="emit('retry')">{{ t('common.refresh') }}</button>
          </p>
          <PageReleases v-else-if="row.type === 'releases'" :block="row" :title="title(row)"
            :rows="view.lists[row.id] ?? []" :preview="preview" />
          <article v-else-if="row.type === 'text'" class="card p-6 space-y-3">
            <h2 v-if="title(row)" class="text-xl font-semibold" dir="auto">{{ title(row) }}</h2>
            <p dir="auto">{{ pageText(row.text, page.fallback, language ?? locale) }}</p>
          </article>
          <HomeOnline v-else-if="row.type === 'online'" :options="blockOptions('online')" :preview="preview" :page-slug="page.slug" />
          <LazyMemberQuestCard v-else-if="row.type === 'quests'" class="member-page" :preview="preview" />
          <template v-else-if="row.type === 'shoutbox'">
            <ShoutboxPreview v-if="preview" />
            <LazyShoutbox v-else embedded />
          </template>
          <template v-else-if="row.type === 'sponsor'">
            <PluginSponsor v-if="view.sponsor" :key="view.sponsor.image" :creative="view.sponsor"
              :preview="preview" @unavailable="missing = true" />
          </template>
          <LazySitePluginBlock v-else :id="row.type" :preview="preview" />
          <template #error="{ clearBoundaryError }">
            <p class="card p-5" role="alert">
              {{ preview ? title(row) || row.type : '' }} {{ t('plugins.blockFailed') }}
              <button v-if="!preview" class="underline" @click="clearBoundaryError()">{{ t('common.refresh') }}</button>
            </p>
          </template>
        </NuxtErrorBoundary>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { pageText, type PageView, type PageBlock } from '~~/shared/utils/sitePages';
import { blockOptions } from '~~/shared/utils/homeOptions';
const props = defineProps<{ view: PageView; preview?: boolean; language?: string }>();
const emit = defineEmits<{ retry: [] }>();
const { t, locale } = useI18n();
const page = computed(() => props.view.page);
const missing = ref(false);
watch(() => props.view.sponsor, () => { missing.value = false; });
const visible = computed(() => page.value.blocks.filter(row => !props.view.disabled.includes(row.id)
  && (row.type !== 'sponsor' || (props.view.sponsor && !missing.value))));
const title = (row: PageBlock) => pageText(row.titles, page.value.fallback, props.language ?? locale.value);
</script>
<style scoped>
.page { container-type:inline-size; overflow-wrap:anywhere }
header { margin-bottom:22px }
.hero { position:relative; isolation:isolate; overflow:hidden; border-radius:var(--room-radius,16px); min-height:clamp(150px,21cqi,264px); display:flex; align-items:end; padding:clamp(22px,4cqi,50px); color:white; background:#0b1528 }
.hero img,.hero:after { position:absolute; inset:0; width:100%; height:100%; z-index:-1; object-fit:cover; object-position:75% 29% }
.hero:after { content:''; background:linear-gradient(var(--shade,90deg),#070b17e8,transparent 86%),linear-gradient(transparent 45%,#060b1555) }
.hero:dir(rtl) { --shade:270deg }
h1 { font:700 clamp(32px,5.5cqi,68px)/1.07 var(--site-title,'Space Grotesk',sans-serif); letter-spacing:-.04em }
.layout { display:flex; flex-wrap:wrap; gap:20px; align-items:start }
.slot { flex:1 1 100%; min-width:0; container-type:inline-size }
article p { white-space:pre-line; line-height:1.7; color:rgb(var(--ink-2)) }
@container (min-width:740px) { .half { flex-basis:calc(50% - 10px) } .phone { display:none } }
@container (max-width:739.99px) { .computer { display:none } }
</style>
