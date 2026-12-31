<script setup lang="ts">
import { computed, ref } from 'vue'
import { TRACKARR_REPOSITORY } from '../../shared/utils/integrationDocs'
import { artwork, donations, shareLinks } from './project'

const props = defineProps<{
  section: 'share' | 'donate'
  text: (key: string) => string
  asset: (file: string) => string
}>()
const selected = ref(0)
const playing = ref(false)
const reddit = ref(false)
const imageType = computed(() => reddit.value ? 'png' : 'webp')
function filename(id: string, format: string) {
  return id + (reddit.value ? '-reddit.' : '.') + format
}
const current = computed(() => artwork[selected.value]!)
const post = computed(() => props.text('message') + ' ' + TRACKARR_REPOSITORY)
const copied = ref('')
const failed = ref(false)

async function copy(value: string) {
  failed.value = false
  try {
    await navigator.clipboard.writeText(value)
    copied.value = value
    setTimeout(() => { if (copied.value === value) copied.value = '' }, 2500)
  } catch {
    failed.value = true
  }
}
</script>

<template>
  <div class="support-kit vp-raw">
    <div v-if="section === 'share'" class="sharing">
      <div class="gallery">
        <div class="formats">
          <button type="button" :aria-pressed="!reddit" @click="reddit = false">{{ text('original') }}</button>
          <button type="button" :aria-pressed="reddit" @click="reddit = true">Reddit · 16:9</button>
          <small v-if="reddit" dir="ltr">1280 × 720</small>
        </div>
        <div class="preview">
          <img :src="asset(filename(current.id, playing ? 'gif' : imageType))" :alt="text(current.title)" />
        </div>
        <div class="choices" :class="{ reddit }">
          <button v-for="(item, index) in artwork" :key="item.id" type="button"
            :aria-pressed="selected === index" @click="selected = index; playing = false">
            <img :src="asset(filename(item.id, imageType))" alt="" />
            {{ text(item.title) }}
          </button>
        </div>
        <div class="actions">
          <button type="button" class="action play" :aria-pressed="playing" @click="playing = !playing">
            <span aria-hidden="true">{{ playing ? '■' : '▶' }}</span>{{ text(playing ? 'stop' : 'play') }}
          </button>
          <a v-for="format in ['gif', imageType]" :key="format" class="action"
            :href="asset(filename(current.id, format))" :download="filename(current.id, format)">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M8 1v9M4 6l4 4 4-4M2 10v4h12v-4"/>
            </svg>{{ format === 'webp' ? 'WebP' : format.toUpperCase() }}
          </a>
        </div>
      </div>
      <div class="post">
        <strong>{{ text('draft') }}</strong>
        <p>{{ text('message') }} <a :href="TRACKARR_REPOSITORY" target="_blank" rel="noopener noreferrer">{{ TRACKARR_REPOSITORY }}</a></p>
        <div class="actions">
          <button class="action primary" type="button" @click="copy(post)">{{ text(copied === post ? 'copied' : 'copyPost') }}</button>
          <a v-for="link in shareLinks(text('message'))" :key="link.name" class="action"
            :href="link.href" target="_blank" rel="noopener noreferrer">{{ link.name }} <span aria-hidden="true">↗</span></a>
        </div>
        <small>{{ text('hint') }}</small>
      </div>
    </div>
    <template v-else>
      <p class="purpose">{{ text('purpose') }}</p>
      <div class="wallets">
        <div v-for="coin in donations" :key="coin.network" class="wallet">
          <img :src="asset('readme/crypto/' + coin.icon + '.svg')" alt="" width="28" height="28" />
          <b>{{ coin.network }}</b>
          <bdi dir="ltr">{{ coin.address }}</bdi>
          <button class="action" type="button" :aria-label="text('copy') + ' ' + coin.network" @click="copy(coin.address)">
            {{ text(copied === coin.address ? 'copied' : 'copy') }}
          </button>
        </div>
      </div>
      <a class="source" :href="TRACKARR_REPOSITORY + '#sponsors'" target="_blank" rel="noopener noreferrer">{{ text('verify') }} ↗</a>
    </template>
    <span role="status" class="feedback" :class="{ failed }">{{ failed ? text('failed') : copied ? text('copied') : '' }}</span>
  </div>
</template>

<style scoped>
.support-kit {
  --edge:var(--vp-c-divider,rgb(var(--line)));
  --paper:var(--vp-c-bg,rgb(var(--surface)));
  --quiet:var(--vp-c-text-2,rgb(var(--ink-2)));
  --accent:var(--wordmark,var(--site-tone));
  container-type:inline-size; line-height:1.55; font-size:15px;
}
.sharing { display:grid; gap:24px; align-items:start }
.gallery,.post { min-width:0 }
.formats { display:flex; flex-wrap:wrap; align-items:center; gap:4px; margin-bottom:12px; color:var(--quiet) }
.formats button { font-size:14px; font-weight:600; padding:6px 10px; border-radius:7px; cursor:pointer }
.formats button[aria-pressed=true] { color:var(--accent); background:color-mix(in srgb,var(--accent) 10%,transparent) }
.formats small { margin-inline-start:auto; font-variant-numeric:tabular-nums }
.choices.reddit img { aspect-ratio:16/9 }
.preview { background:#030a13; border-radius:14px; overflow:hidden }
.preview img { display:block; width:100%; height:auto }
.choices { display:grid; align-items:start; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; margin:16px 0 }
.choices button { text-align:start; font-size:13px; font-weight:600; color:var(--quiet); cursor:pointer }
.choices img { width:100%; aspect-ratio:2.4; object-fit:contain; background:#030a13; border-radius:7px; margin-bottom:6px; opacity:.72 }
.choices button:hover img,.choices button[aria-pressed=true] img { opacity:1 }
.choices button[aria-pressed=true] { color:var(--accent) }
.choices button[aria-pressed=true] img { outline:2px solid currentColor; outline-offset:2px }
.actions { display:flex; flex-wrap:wrap; gap:8px; align-items:center }
.support-kit .action {
  display:inline-flex; align-items:center; justify-content:center; gap:7px; cursor:pointer;
  border:1px solid var(--edge); background:var(--paper); color:inherit; border-radius:8px;
  padding:8px 12px; line-height:1.4; font-weight:600; font-size:14px; text-decoration:none;
}
.support-kit .action:hover { border-color:var(--accent); color:var(--accent) }
.support-kit .play { margin-inline-end:auto }
.support-kit .play span { color:var(--accent); font-size:12px }
.support-kit .primary { background:#74e3ca; color:#062724; border-color:transparent }
.support-kit .primary:hover { background:#92f2dc; color:#062724 }
.post { border:1px solid var(--edge); background:var(--paper); border-radius:14px; padding:clamp(16px,3cqw,26px) }
.post strong { font:700 20px/1.3 var(--display) }
.post p { margin:18px 0; overflow-wrap:anywhere; user-select:text }
.post a,.source { color:var(--accent); text-decoration:underline; text-underline-offset:3px }
.post .actions { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)) }
.post .primary { grid-column:1/-1 }
.post a.action { padding-inline:4px; gap:4px }
.post small { display:block; margin-top:18px; font-size:14px; color:var(--quiet) }
.purpose { max-width:68ch; margin:0 0 22px }
.wallets { background:var(--paper); border:1px solid var(--edge); border-radius:14px }
.wallet { display:grid; align-items:center; grid-template-columns:28px 1fr auto; padding:16px; gap:10px 12px }
.wallet+.wallet { border-top:1px solid var(--edge) }
.wallet bdi { grid-row:2; grid-column:1/-1; overflow-wrap:anywhere; user-select:all; color:var(--quiet); font:14px/1.6 var(--font-mono,monospace) }
.source { display:inline-block; margin-top:18px }
.feedback:not(.failed) { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
.failed { display:block; margin-top:12px; color:var(--quiet) }
@container (min-width:800px) {
  .sharing { grid-template-columns:minmax(0,1.8fr) minmax(310px,1fr) }
  .wallet { grid-template-columns:28px 118px 1fr auto; padding:20px }
  .wallet bdi { grid-column:auto; grid-row:auto }
}
</style>
