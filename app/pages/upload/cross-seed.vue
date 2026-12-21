<script setup lang="ts">
import { flattenCategories } from '~~/shared/utils/categoryTree';
import { MAX_TORRENT_BYTES, type SeedMode } from '~~/shared/utils/release/crossSeed';
import { SeedClient, SeedRequestError, type SeedRow } from '~~/shared/utils/release/seedClient';

const { t } = useI18n();
const demo = useDemoMode();
useHead({ title: () => t('seed.title') });
const { data: config, refresh } = await useFetch<{
  source: string; announceUrl: string; importPerMinute: number;
}>('/api/upload-assistant/config');
const { data: categories } = await useSharedFetch<{ id: string; name: string }[]>('/api/categories');
const origin = useRequestURL().origin;
const mode = ref<SeedMode>('cross-seed');
const category = ref('');
const rows = ref<SeedRow[]>([]);
const selected = ref(new Set<number>());
const available = computed(() => rows.value.filter(r => r.hash));
const missing = computed(() => rows.value.filter(canPublish));
const dragging = ref(false);
const busy = ref(false);
const progress = ref('');
const error = ref('');
const copied = ref(false);
let client: SeedClient;
let job: AbortController | undefined;
onUnmounted(() => job?.abort());

function canPublish(row: SeedRow) {
  return row.status === 'missing' || row.status === 'failed';
}
function reset() {
  rows.value = [];
  selected.value.clear();
  error.value = '';
}
function selectAll(checked: boolean) {
  selected.value.clear();
  if (checked) rows.value.forEach((row, i) => { if (canPublish(row)) selected.value.add(i); });
}
async function run(action: (signal: AbortSignal) => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  progress.value = t('upload.processing');
  job = new AbortController();
  try {
    await action(job.signal);
  } catch (e) {
    if (!job.signal.aborted) {
      error.value = e instanceof SeedRequestError
        ? t('seed.request', { status: e.status }) : t('seed.error');
    }
  } finally {
    busy.value = false;
    progress.value = '';
  }
}
function choose(files?: FileList | null) {
  dragging.value = false;
  if (!files?.length || busy.value || !config.value) return;
  const list = Array.from(files).filter(f => /\.torrent$/i.test(f.name));
  if (!list.length) { error.value = t('upload.selectTorrentFile'); return; }
  if (list.length > 200) { error.value = t('seed.limit'); return; }
  client = new SeedClient(mode.value, config.value.source, config.value.importPerMinute);
  run(async signal => {
    rows.value = await client.scan(list.map(file => ({
      name: file.name,
      async read() {
        if (file.size > MAX_TORRENT_BYTES) throw new Error('Too large');
        return new Uint8Array(await file.arrayBuffer());
      },
    })), signal);
    selectAll(true);
  });
}
function pick(event: Event) {
  const input = event.target as HTMLInputElement;
  choose(input.files);
  input.value = '';
}
function publish() {
  run(async signal => {
    const queue = [...selected.value];
    for (const [pos, index] of queue.entries()) {
      const row = rows.value[index]!;
      try {
        await client.publish(row, category.value, [], signal, seconds => {
          progress.value = seconds ? t('seed.wait', { seconds }) : (pos + 1) + ' / ' + queue.length;
        });
        selected.value.delete(index);
      } catch (e) {
        if (signal.aborted) return;
        row.status = 'failed';
        if (e instanceof SeedRequestError && [400, 409, 413].includes(e.status)) continue;
        throw e;
      }
    }
  });
}
function downloadZip() {
  run(async signal => {
    const { zipSync } = await import('fflate');
    const entries: Record<string, Uint8Array> = {};
    let total = 0;
    for (const [i, row] of available.value.entries()) {
      progress.value = (i + 1) + ' / ' + available.value.length;
      const bytes = await client.download(row, signal);
      total += bytes.length;
      if (total > 64 * 1024 ** 2) { error.value = t('seed.limit'); return; }
      entries[row.hash + '.torrent'] = bytes;
    }
    const url = URL.createObjectURL(new Blob([zipSync(entries, { level: 0 })], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'trackarr-' + mode.value + '.zip';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
}
async function copyAnnounce() {
  try {
    await navigator.clipboard.writeText(config.value!.announceUrl);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 2500);
  } catch { error.value = t('upload.copyFailed'); }
}
</script>

<template>
  <div class="seeds">
    <header>
      <h1>{{ t('seed.title') }}</h1>
      <NuxtLink to="/upload" class="btn btn-secondary"><Icon name="ph:arrow-left" class="rtl:scale-x-[-1]" />{{ t('upload.title') }}</NuxtLink>
    </header>
    <button v-if="!config" class="btn btn-secondary" @click="refresh()">{{ t('torrents.list.retry') }}</button>
    <template v-else>
      <div v-if="!rows.length" class="workspace card" :inert="busy">
        <div class="modes">
          <button v-for="choice in (['cross-seed', 'rescue'] as const)" :key="choice"
            :aria-pressed="mode === choice" @click="mode = choice">
            <Icon :name="choice === 'rescue' ? 'ph:lifebuoy-duotone' : 'ph:git-fork-duotone'" />
            <span><strong>{{ t('seed.' + choice) }}</strong>{{ t('seed.' + choice + 'Hint') }}</span>
            <Icon :name="mode === choice ? 'ph:check-circle-fill' : 'ph:circle'" />
          </button>
          <p class="note"><Icon name="ph:shield-check-duotone" />{{ t('seed.privacy') }}</p>
        </div>
        <section class="drop" :class="{ dragging }" @dragover.prevent="dragging = true" @dragleave.self="dragging = false"
          @drop.prevent="choose($event.dataTransfer?.files)">
          <svg width="176" height="80" viewBox="0 0 176 80" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <rect x="4" y="12" width="49" height="56" rx="8" fill="currentColor" fill-opacity=".08" />
            <path d="M15 27h27M15 37h27M15 47h18" opacity=".7" stroke-linecap="round"/>
            <g v-if="mode === 'cross-seed'">
              <path d="M53 40h21q13 0 13-12t13-12h25M74 40q13 0 13 12t13 12h25"/>
              <circle cx="139" cy="16" r="13"/><circle cx="139" cy="64" r="13"/>
              <circle cx="139" cy="16" r="5" fill="currentColor"/><circle cx="139" cy="64" r="5" fill="currentColor"/>
            </g>
            <g v-else>
              <path d="M53 40h68m-8-8 8 8-8 8"/><circle cx="139" cy="40" r="17"/>
              <circle cx="139" cy="40" r="7" fill="currentColor"/>
            </g>
          </svg>
          <h2>{{ t('seed.drop') }}</h2>
          <div class="actions">
            <label class="btn btn-primary"><Icon name="ph:files" />.torrent<input class="sr-only" type="file" multiple accept=".torrent" @change="pick" /></label>
            <label class="btn btn-secondary"><Icon name="ph:folder-open" />{{ t('assistant.pickFolder') }}<input class="sr-only" type="file" multiple webkitdirectory @change="pick" /></label>
          </div>
          <small>BitTorrent v1 · 200 × {{ t('upload.limit') }}</small>
        </section>
      </div>
      <section v-else class="card results" :inert="busy">
        <header>
          <h2>{{ t('seed.' + mode) }} · {{ rows.length }}</h2>
          <button class="btn btn-secondary" @click="reset"><Icon name="ph:arrow-counter-clockwise" />{{ t('common.reset') }}</button>
        </header>
        <p v-if="mode === 'cross-seed'" class="note">{{ t('seed.recheck') }}</p>
        <div class="list">
          <div v-for="(row, i) in rows" :key="i" class="line">
            <input v-if="canPublish(row)" v-model="selected" type="checkbox" :value="i" :aria-label="row.input.name" />
            <Icon v-else :name="row.hash ? 'ph:check-circle-duotone' : 'ph:warning-circle'" :class="{ 'text-seed': row.hash }" />
            <div class="file">
              <NuxtLink v-if="row.hash" :to="'/torrents/' + row.hash">{{ row.preview?.name }}</NuxtLink>
              <span v-else>{{ row.preview?.name || row.input.name }}</span>
              <small v-if="row.preview" dir="ltr">
                {{ formatSize(row.preview.size) }}
                <code :title="row.preview.original">{{ row.preview.original.slice(0, 10) }}</code>
                <template v-if="row.preview.original !== (row.hash || row.preview.hash)">
                  → <code :title="row.hash || row.preview.hash">{{ (row.hash || row.preview.hash).slice(0, 10) }}</code>
                </template>
              </small>
            </div>
            <span class="state" :class="{ 'text-danger': ['invalid','unsafe','failed'].includes(row.status), 'text-seed': row.hash }">{{ t('seed.' + row.status) }}</span>
            <TorrentDownload v-if="row.hash" :hash="row.hash" :name="row.input.name" class="btn btn-secondary"><Icon name="ph:download-simple" /></TorrentDownload>
          </div>
        </div>
        <div v-if="missing.length" class="actions">
          <label><input type="checkbox" :checked="selected.size === missing.length" :indeterminate="!!selected.size && selected.size < missing.length"
            @change="selectAll(($event.target as HTMLInputElement).checked)" />{{ t('seed.missing') }} ({{ missing.length }})</label>
          <select v-model="category" class="input" :aria-label="t('common.category')">
            <option value="">{{ t('assistant.noCategory') }}</option>
            <option v-for="c in flattenCategories(categories ?? [])" :key="c.id" :value="c.id">{{ c.path }}</option>
          </select>
          <button class="btn btn-primary" :disabled="!selected.size" @click="publish"><Icon name="ph:upload-simple" />{{ t('assistant.publish') }} ({{ selected.size }})</button>
        </div>
        <div v-if="available.length && !demo" class="actions">
          <button class="btn btn-secondary" @click="downloadZip"><Icon name="ph:file-zip" />{{ t('torrents.detail.download') }} .zip ({{ available.length }})</button>
          <span class="note">{{ t('seed.secret') }}</span>
        </div>
      </section>
      <div v-if="busy" class="actions job" role="status">
        <Icon name="ph:circle-notch" class="animate-spin" />{{ progress }}
        <button class="btn btn-secondary" @click="job?.abort()">{{ t('common.cancel') }}</button>
      </div>
      <p v-if="error" role="alert" class="text-danger mt-4">{{ error }}</p>
      <div v-if="mode === 'rescue' && !demo" class="actions mt-5">
        <button class="btn btn-secondary" @click="copyAnnounce"><Icon name="ph:copy" />{{ t(copied ? 'common.copied' : 'upload.copyAnnounce') }}</button>
        <span class="note">{{ t('seed.replace') }}</span>
      </div>
      <details class="card">
        <summary><Icon name="ph:terminal-window-duotone" />{{ t('assistant.cli.title') }}</summary>
        <pre dir="ltr">node trackarr-upload.mjs ./torrents --{{ mode }} --url {{ origin }} --dry-run</pre>
        <div class="actions">
          <a class="btn btn-secondary" href="/tools/trackarr-upload.mjs" download>{{ t('assistant.cli.download') }}</a>
          <NuxtLink to="/integrations" class="underline">{{ t('assistant.cli.apiKey') }}</NuxtLink>
        </div>
      </details>
    </template>
  </div>
</template>

<style scoped>
.seeds { --tone:var(--site-tone,rgb(var(--ink))); --pad:clamp(16px,1.65vw,26px); container:seeds / inline-size; font-size:14px; padding-bottom:30px }
header,.actions,.modes button,.note,summary,label,.line,.job { display:flex; align-items:center; gap:12px }
header,.actions { flex-wrap:wrap }
header { justify-content:space-between; margin-bottom:20px }
h1,h2,strong { font:600 clamp(26px,2.4vw,36px)/1.16 var(--display,var(--font-heading)); letter-spacing:-.04em }
h2 { font-size:22px; letter-spacing:-.025em }
.workspace { display:grid; grid-template-columns:minmax(300px,2fr) minmax(0,3fr); gap:var(--pad); padding:var(--pad) }
.modes { display:grid; gap:12px }
.modes button { text-align:start; align-items:flex-start; border:1px solid rgb(var(--line)); border-radius:var(--room-radius,12px); padding:18px; color:rgb(var(--ink-2)) }
strong { display:block; font-size:18px; margin-bottom:6px; color:rgb(var(--ink)); letter-spacing:-.02em }
.modes button[aria-pressed=true],.modes button:hover { border-color:var(--tone); background:color-mix(in srgb,var(--tone) 6%,transparent) }
.iconify { flex:none; font-size:20px }
.modes .iconify,summary .iconify,svg { color:var(--tone) }
.modes button .iconify:first-child { font-size:25px }
.modes button .iconify:last-child { margin-inline-start:auto }
.note,small,pre { color:rgb(var(--ink-2)); font-size:13px }
.note { max-width:76ch; gap:9px }
.drop { position:relative; isolation:isolate; display:grid; min-height:310px; gap:18px; justify-items:center; text-align:center; align-content:center; padding:24px 12px; border:1px dashed color-mix(in srgb,var(--tone) 50%,transparent); border-radius:var(--room-radius,12px); background:radial-gradient(ellipse at 50% 30%,color-mix(in srgb,var(--tone) 14%,transparent),transparent 72%) }
.drop::before { content:''; position:absolute; inset:0; z-index:-1; background:radial-gradient(var(--tone) .9px,transparent 1px) center/14px 14px; opacity:.17; mask-image:linear-gradient(black,transparent 90%) }
.drop.dragging { border-color:var(--tone); background-color:rgb(var(--ink)/.07) }
.dragging > * { pointer-events:none }
.actions { gap:10px }
.drop .actions { justify-content:center }
label,summary,input { cursor:pointer }
label:focus-within { outline:2px solid var(--tone); outline-offset:3px }
.results,details { padding:var(--pad) }
.list { margin:18px 0; max-height:50vh; overflow:auto }
.line { padding:12px 4px; border-top:1px solid rgb(var(--line)) }
.file { flex:1; min-width:0; overflow-wrap:anywhere; font-weight:500 }
.file small { display:block; font-weight:400; margin-top:4px; text-align:start }
code { font:12px var(--font-mono); margin-inline-start:6px }
.state { max-width:34%; font-size:13px }
select { width:auto; max-width:100%; margin-inline-start:auto; text-overflow:ellipsis }
.results .actions + .actions,details { margin-top:20px }
.job { position:sticky; bottom:10px; padding:12px; background:rgb(var(--surface)); border:1px solid rgb(var(--line)); justify-content:center }
summary { font-weight:500 }
summary::-webkit-details-marker { display:none }
pre { margin:16px 0; padding:14px; background:rgb(var(--bg)); overflow:auto }
@container seeds (max-width:760px) {
  .workspace { grid-template-columns:1fr }
  .modes button { padding:13px }
  .drop { min-height:245px; gap:12px }
  .line { flex-wrap:wrap; gap:8px }
  .file { flex-basis:75% }
  .state { max-width:none; margin-inline-start:26px; flex:1 }
  select { width:100% }
  .actions .btn { flex:auto }
}
</style>
