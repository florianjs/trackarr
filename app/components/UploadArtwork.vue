<script setup lang="ts">
import type { PosterChoice } from '~/utils/posterChoice';
import { categoryIcon, releaseTags } from '~/utils/catalog';

defineProps<{ title: string; category?: string; tmdbId: string; imdbId: string }>();
const emit = defineEmits<{ tmdb: [id: string] }>();
const poster = defineModel<PosterChoice>('poster', { required: true });
const banner = defineModel<PosterChoice>('banner', { required: true });
const posterField = useTemplateRef('posterField');
const bannerField = useTemplateRef('bannerField');
const { t } = useI18n();
</script>

<template>
  <section class="card images">
    <h2><Icon name="ph:images-duotone" />{{ t('upload.artwork') }}</h2>
    <div class="preview" aria-hidden="true">
      <svg v-if="!bannerField?.previewUrl" class="backdrop" viewBox="0 0 460 190" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="sky" x2="0" y2="1">
            <stop stop-color="#181735"/><stop offset=".52" stop-color="#7359ae"/><stop offset=".86" stop-color="#ffac94"/>
          </linearGradient>
          <linearGradient id="sun" x2="0" y2="1">
            <stop stop-color="#fff5c9"/><stop offset="1" stop-color="#f6afc0"/>
          </linearGradient>
        </defs>
        <path fill="url(#sky)" d="M0 0h460v190H0z"/>
        <circle cx="345" cy="82" r="44" fill="url(#sun)" />
        <g fill="#fff" opacity=".8">
          <circle v-for="i in 52" :key="i" :cx="(i * 331) % 460" :cy="(i * i * 19) % 98" :r=".38 + i % 4 * .13" />
        </g>
        <path d="M0 110 75 37 142 91 182 74 236 114 262 100 308 132 389 71 418 85 460 52V190H0" fill="#58468d" />
        <path d="M0 65 96 114 130 95 226 153 276 138 354 112 365 115 442 74 460 83V190H0" fill="#352e69" />
        <path d="M0 124 73 97 120 118 164 129 211 148 275 161 355 128 394 120 460 89V190H0" fill="#201e48" />
        <path d="M0 134 147 142 254 182 340 162 390 140 460 120V190H0" fill="#13142e" />
      </svg>
      <img v-else class="backdrop" :src="bannerField.previewUrl" alt="" />
      <div class="cover">
        <img v-if="posterField?.previewUrl" :src="posterField.previewUrl" alt="" />
        <Icon v-else :name="categoryIcon(category)" />
      </div>
      <div class="min-w-0">
        <span class="block truncate">{{ category || t('markdown.preview') }}</span>
        <strong class="block truncate">{{ title || t('upload.details') }}</strong>
        <span v-if="title" class="block truncate">{{ releaseTags(title).join(' · ') }}</span>
      </div>
    </div>
    <PosterField ref="posterField" v-model="poster" studio
      :has-media-ids="Boolean(imdbId.trim() || tmdbId.trim())"
      @pick-tmdb="id => { if (!tmdbId.trim()) emit('tmdb', String(id)) }" />
    <PosterField ref="bannerField" v-model="banner" studio banner />
    <p class="hint">{{ t('poster.artHint') }}</p>
  </section>
</template>

<style scoped>
.images { min-width:0; padding:var(--pad); container:art / inline-size }
h2 { display:flex; align-items:center; gap:10px; font:600 18px/1.3 var(--display,var(--font-heading)); letter-spacing:-.025em }
h2 .iconify { color:var(--tone); font-size:21px }
.hint { color:rgb(var(--ink-2)); font-size:12px }
.images :deep(.artwork > label) { display:block; font-size:13px; font-weight:500; color:rgb(var(--ink-2)); margin:0 }
.preview { position:relative; isolation:isolate; display:flex; align-items:flex-end; padding:18px; gap:15px; color:white; height:clamp(158px,14vw,200px); margin-block:18px 6px; border-radius:min(var(--room-radius,8px),12px); overflow:hidden; background:#151426 }
.backdrop,.preview::after { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:-1 }
.preview::after { content:''; background:linear-gradient(0deg,#10102bf7,transparent 85%) }
.cover { display:grid; place-items:center; flex:none; width:clamp(68px,5.6vw,92px); aspect-ratio:2/3; border:1px solid #ffffff42; background:#fff1; backdrop-filter:blur(14px); border-radius:7px; overflow:hidden; font-size:25px }
.cover img { width:100%; height:100%; min-height:0; object-fit:cover }
.preview span:not(.iconify) { font-size:12px; color:#e4ddf8 }
.preview strong { font:600 21px/1.45 var(--display,var(--font-heading)); letter-spacing:-.03em }
.images :deep(.artwork) { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; padding-block:15px }
.images :deep(.artwork + .artwork) { border-top:1px solid rgb(var(--line)) }
.images :deep(.artwork > div) { margin:0; min-width:0 }
.images :deep(.artwork > div:first-of-type) { flex:1 0 auto; max-width:100% }
.images :deep(.artwork > div > div > div) { justify-content:flex-end }
.images :deep(.artwork .btn:focus-within) { outline:2px solid var(--tone) }
.images :deep(.artwork > div:last-child:not(:first-of-type)) { width:100% }
@container art (max-width:340px) {
  .preview { height:148px }
  .preview strong { font-size:17px }
}
</style>
