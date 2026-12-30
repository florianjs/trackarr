<script setup lang="ts">
import { titleSources, type TitleSource } from '~~/shared/utils/animation';
import { UPLOAD_CLI_DOCS } from '~~/shared/utils/integrationDocs';
import { createSeedDraft, needsReview, type SeedCategory, type SeedDraft } from '~~/shared/utils/release/seedDraft';
import { isDescriptionLanguage } from '~~/shared/utils/release/labels';
import { formatSize as formatReleaseSize } from '~~/shared/utils/release/description';
import { categoryTree, flattenCategories } from '~~/shared/utils/categoryTree';
import { MAX_TORRENT_BYTES, type SeedMode } from '~~/shared/utils/release/crossSeed';
import { runQueue } from '~~/shared/utils/release/seedQueue';
import { SeedClient, SeedRequestError, type SeedRow } from '~~/shared/utils/release/seedClient';

const { t, locale } = useI18n();
const language = computed(() => isDescriptionLanguage(locale.value) ? locale.value : 'en');
const demo = useDemoMode();
// "Bulk upload" of the Upload page: the same workflow, without the choice of a mode
const route = useRoute();
const bulk = computed(() => route.query.bulk === '1');
const limit = computed(() => bulk.value ? 5000 : 1000);
useHead({ title: () => t(bulk.value ? 'seed.bulkTitle' : 'seed.title') });
const { data: config, refresh } = await useFetch<{
  source: string; announceUrl: string; importPerMinute: number; categories: SeedCategory[];
}>('/api/upload-assistant/config');
const categories = computed(() => flattenCategories(categoryTree(config.value?.categories ?? [])));
const categoryNames = computed(() => new Map(categories.value.map(c => [c.id, c.path])));
const origin = useRequestURL().origin;
const mode = ref<SeedMode>('cross-seed');
const category = ref('');
const rows = ref<SeedRow[]>([]);
const selected = ref(new Set<number>());
const migrating = computed(() => mode.value === 'migrate');
const exact = (row: SeedRow) => !!row.hash && row.hash === row.preview?.original;
const downloadable = (row: SeedRow) => !!row.hash && !(migrating.value && exact(row));
const available = computed(() => rows.value.filter(downloadable));
const replacements = computed(() => rows.value.filter(exact));
function migrationStatus(row: SeedRow) {
  if (row.hash) return exact(row) ? 'replaceTask' : 'addTask';
  return row.status === 'missing' ? 'unavailable' : row.status;
}
function saveReport() {
  const report = rows.value.map(row => ({ original: row.preview?.original, target: row.hash, action: migrationStatus(row) }));
  saveFile('trackarr-migration.json', new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
}
const missing = computed(() => rows.value.filter(canPublish));
const search = ref('');
const filter = ref('all');
const editing = ref(-1);
const page = ref(1);
const list = ref<HTMLElement>();
const pageSize = 40;
const review = (row: SeedRow) => canPublish(row) && (row.status === 'failed' || (row.draft && needsReview(row.draft)));
const tabs = computed(() => [
  { id: 'all', label: t('common.all'), count: rows.value.length },
  ...(migrating.value ? [
    { id: 'exact', label: t('seed.replaceTask'), count: replacements.value.length },
    { id: 'review', label: t('seed.review'), count: rows.value.filter(r => !r.hash).length },
  ] : [
    { id: 'missing', label: t('seed.missing'), count: missing.value.length },
    { id: 'review', label: t('seed.review'), count: rows.value.filter(review).length },
  ]),
  { id: 'ready', label: t('seed.ready'), count: available.value.length },
]);
const filtered = computed(() => {
  const q = search.value.toLowerCase().trim();
  return rows.value.map((row, i) => ({ row, i })).filter(({ row, i }) => {
    if (editing.value === i) return true;
    if (filter.value === 'missing' && !canPublish(row)) return false;
    if (filter.value === 'exact' && !exact(row)) return false;
    if (filter.value === 'review' && (migrating.value ? !!row.hash : !review(row))) return false;
    if (filter.value === 'ready' && !downloadable(row)) return false;
    return !q || [row.input.name, row.preview?.name, row.draft?.name, categoryNames.value.get(row.draft?.categoryId ?? '')]
      .some(v => v?.toLowerCase().includes(q));
  });
});
const pages = computed(() => Math.ceil(filtered.value.length / pageSize));
const visible = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize));
const minutes = computed(() => Math.max(1, Math.ceil(selected.value.size / (config.value?.importPerMinute || 10))));
const chosen = computed(() => [...selected.value].flatMap(i => rows.value[i]?.draft ?? []));
const { sources } = useTitleSources();
const searches = computed(() => sources.value.map(source => ({
  source,
  drafts: chosen.value.filter(d => d.kind && d.query.trim() && !d.title
    && (!d.results || d.resultSource !== source) && (source !== 'tvmaze' || d.kind === 'tv')),
})).filter(search => search.drafts.length));
watch([filter, search], () => { page.value = 1; editing.value = -1; });
watch(pages, n => { page.value = Math.max(1, Math.min(n, page.value)); });
watch(page, () => { editing.value = -1; list.value?.scrollTo(0, 0); });
function applyCategory() {
  for (const draft of chosen.value) draft.categoryId = category.value;
  category.value = '';
}
function enrich(drafts: SeedDraft[], source: TitleSource) {
  run(async signal => {
    for (const [pos, draft] of drafts.entries()) {
      progress.value = titleSources[source] + ' · ' + (pos + 1) + ' / ' + drafts.length;
      await client.enrich(draft, signal, source);
    }
  });
}
const dragging = ref(false);
const busy = ref(false);
const progress = ref('');
const error = ref('');
const copied = ref(false);
let client: SeedClient;
let job: AbortController | undefined;
let countdown: ReturnType<typeof setInterval> | undefined;
function showProgress(index: number, total: number, seconds: number, reason = 'seed.wait') {
  clearInterval(countdown);
  const position = index + ' / ' + total;
  if (!seconds) { progress.value = position; return; }
  const until = Date.now() + seconds * 1000;
  function tick() {
    const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    progress.value = position + ' · ' + t(reason, { seconds: left });
  }
  tick();
  countdown = setInterval(tick, 1000);
}
const publishing = useLongJob(() => t('seed.leave'));
onUnmounted(() => job?.abort());
// The same page serves both entries: start clean when switching
watch(bulk, () => { job?.abort(); mode.value = 'cross-seed'; reset(); });

function canPublish(row: SeedRow) {
  return !migrating.value && (row.status === 'missing' || row.status === 'failed');
}
function reset() {
  editing.value = -1;
  category.value = search.value = '';
  filter.value = 'all';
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
  const { signal } = job;
  try {
    await action(signal);
  } catch (e) {
    if (!signal.aborted) {
      error.value = e instanceof SeedRequestError
        ? t('seed.request', { status: e.status }) : t('seed.error');
    }
  } finally {
    clearInterval(countdown);
    busy.value = false;
    progress.value = '';
  }
}
function choose(files?: FileList | null) {
  dragging.value = false;
  if (!files?.length || busy.value || !config.value) return;
  const list = Array.from(files).filter(f => /\.torrent$/i.test(f.name));
  if (!list.length) { error.value = t('upload.selectTorrentFile'); return; }
  if (list.length > limit.value) { error.value = t('seed.limit', { count: limit.value }); return; }
  const settings = config.value;
  client = new SeedClient(mode.value, config.value.source, config.value.importPerMinute, '', '', bulk.value);
  run(async signal => {
    const scanned = await client.scan(list.map(file => ({
      name: file.name,
      async read() {
        if (file.size > MAX_TORRENT_BYTES) throw new Error('Too large');
        return new Uint8Array(await file.arrayBuffer());
      },
    })), signal, done => { progress.value = done + ' / ' + list.length; },
    // One lost lookup must not throw away thousands of files
    lookup => runQueue([lookup], ask => ask(), {
      signal,
      onFailed: (_, e) => { throw e; },
      waiting: (_, seconds) => showProgress(list.length, list.length, seconds, 'seed.retry'),
    }));
    // Reading a file ignores the signal: do not bring back a cancelled list
    signal.throwIfAborted();
    rows.value = scanned;
    // A compatible export can point at a task that is itself in the inventory.
    // Prefer editing that exact task and offer at most one download per new hash.
    const targets = new Set(replacements.value.map(row => row.hash));
    for (const row of rows.value) {
      if (migrating.value && row.hash && !exact(row)) {
        if (targets.has(row.hash)) {
          row.status = 'duplicate';
          row.hash = undefined;
        } else targets.add(row.hash);
      }
      if (row.preview && canPublish(row)) row.draft = createSeedDraft(row.preview, settings.categories, language.value);
    }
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
    editing.value = -1;
    filter.value = 'all';
    search.value = '';
    const queue = [...selected.value];
    publishing.value = true;
    try {
      await runQueue(queue, async (index, pos) => {
        await client.publish(rows.value[index]!, '', [], signal, seconds => showProgress(pos + 1, queue.length, seconds));
        selected.value.delete(index);
      }, {
        signal,
        onFailed: index => { rows.value[index]!.status = 'failed'; },
        waiting: (pos, seconds) => showProgress(pos + 1, queue.length, seconds, 'seed.retry'),
      });
    } finally {
      publishing.value = false;
    }
  });
}
function saveFile(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function downloadOne(row: SeedRow) {
  run(async signal => {
    const bytes = await client.download(row, signal);
    saveFile(row.hash + '.torrent', new Blob([bytes], { type: 'application/x-bittorrent' }));
  });
}
function downloadZip() {
  run(async signal => {
    const { zipSync } = await import('fflate');
    const queue = [...available.value];
    let entries: Record<string, Uint8Array> = {};
    let total = 0;
    let part = 0;
    let done = 0;
    // One archive per 64 MB: the whole set never has to fit in memory.
    // Each entry also costs its ZIP headers, under 200 bytes with these names.
    const HEADERS = 200;
    function save(last: boolean) {
      if (!total) return;
      const suffix = part || !last ? '-' + (++part) : '';
      saveFile('trackarr-' + (bulk.value ? 'bulk' : mode.value) + suffix + '.zip',
        new Blob([zipSync(entries, { level: 0 })], { type: 'application/zip' }));
      entries = {};
      total = 0;
    }
    let stopped: unknown;
    await runQueue(queue, async (row, i) => {
      showProgress(i + 1, queue.length, 0);
      const bytes = await client.download(row, signal);
      if (total + bytes.length + HEADERS > 64 * 1024 ** 2) save(false);
      entries[row.hash + '.torrent'] = bytes;
      total += bytes.length + HEADERS;
      done++;
    }, {
      signal,
      onFailed: () => {},
      waiting: (i, seconds) => showProgress(i + 1, queue.length, seconds, 'seed.retry'),
    }).catch((e: unknown) => { stopped = e; });
    // Cancelling drops the open part. After a failure, keep what was received.
    signal.throwIfAborted();
    if (stopped && !done) throw stopped;
    save(true);
    if (done < queue.length) error.value = t('seed.zipPartial', { count: queue.length - done });
  });
}
async function copyAnnounce() {
  try {
    if (migrating.value) {
      await refresh();
      if (!config.value?.announceUrl) throw new Error();
    }
    await navigator.clipboard.writeText(config.value!.announceUrl);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 2500);
  } catch { error.value = t('upload.copyFailed'); }
}
</script>

<template>
  <div class="seeds">
    <header>
      <h1>{{ t(bulk ? 'seed.bulkTitle' : 'seed.title') }}</h1>
      <NuxtLink to="/upload" class="btn btn-secondary"><Icon name="ph:arrow-left" class="rtl:scale-x-[-1]" />{{ t('upload.title') }}</NuxtLink>
    </header>
    <button v-if="!config" class="btn btn-secondary" @click="refresh()">{{ t('torrents.list.retry') }}</button>
    <template v-else>
      <FeatureHint v-if="!bulk && !rows.length && !busy" v-slot="{ dismiss }" feature="migrate" class="mb-4">
        <button class="underline font-semibold" @click="mode = 'migrate'; dismiss()">{{ t('seed.migrate') }}</button>
      </FeatureHint>
      <section v-if="migrating" class="destination">
        <h2 dir="ltr">{{ origin }}</h2>
        <p>{{ t('seed.migrateHint') }}</p>
        <p>{{ t('seed.migrateSteps') }}</p>
      </section>
      <div v-if="!rows.length" class="workspace card" :inert="busy">
        <div v-if="bulk" class="guide">
          <p>{{ t('seed.bulkIntro') }}</p>
          <p class="note"><Icon name="ph:folder-open-duotone" />{{ t('seed.bulkReview') }}</p>
          <p class="note"><Icon name="ph:arrow-clockwise" />{{ t('seed.bulkResume') }}</p>
          <p class="note"><Icon name="ph:shield-check-duotone" />{{ t('seed.privacy') }}</p>
        </div>
        <div v-else class="modes">
          <button v-for="choice in (['cross-seed', 'rescue', 'migrate'] as const)" :key="choice"
            :aria-pressed="mode === choice" @click="mode = choice">
            <Icon :name="choice === 'migrate' ? 'ph:lighthouse-duotone' : choice === 'rescue' ? 'ph:lifebuoy-duotone' : 'ph:git-fork-duotone'" />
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
          <small>BitTorrent v1 · {{ limit.toLocaleString(locale) }} × {{ t('upload.limit') }}</small>
        </section>
      </div>
      <section v-else class="card results" :inert="busy">
        <header>
          <h2>{{ t(bulk ? 'seed.bulkTitle' : 'seed.' + mode) }} · {{ rows.length }}</h2>
          <button v-if="migrating" class="btn btn-secondary" @click="saveReport"><Icon name="ph:file-text" />{{ t('seed.report') }}</button>
          <button class="btn btn-secondary" @click="reset"><Icon name="ph:arrow-counter-clockwise" />{{ t('common.reset') }}</button>
        </header>
        <p v-if="mode === 'cross-seed'" class="note">{{ t('seed.recheck') }}</p>
        <div class="toolbar actions">
          <button v-for="tab in tabs" :key="tab.id" :aria-pressed="filter === tab.id" @click="filter = tab.id">
            {{ tab.label }} <b>{{ tab.count }}</b>
          </button>
          <input v-model="search" class="input" type="search" :aria-label="t('common.search')" :placeholder="t('common.search')" />
        </div>
        <div v-for="{ source, drafts } in searches" :key="source" class="actions enrichment">
          <button class="btn btn-secondary" @click="enrich(drafts, source)">
            <Icon name="ph:film-strip" />{{ t('poster.searchProvider', { source: titleSources[source] }) }} ({{ drafts.length }})
          </button>
          <p class="note">{{ source === 'tmdb' ? t('seed.tmdb') : t('seed.animation', { source: titleSources[source] }) }}</p>
        </div>
        <div ref="list" class="list">
          <p v-if="!visible.length" class="note py-5">{{ t('torrents.list.noResults') }}</p>
          <template v-for="{ row, i } in visible" :key="i">
            <div class="line" :class="{ editing: editing === i }">
              <input v-if="canPublish(row)" v-model="selected" type="checkbox" :value="i" :aria-label="row.input.name" />
              <Icon v-else :name="row.hash ? 'ph:check-circle-duotone' : 'ph:warning-circle'" :class="{ 'text-seed': row.hash }" />
              <div class="file">
                <NuxtLink v-if="row.hash" :to="'/torrents/' + row.hash">{{ row.draft?.name || row.preview?.name }}</NuxtLink>
                <button v-else-if="row.draft" class="text-start" @click="editing = editing === i ? -1 : i">{{ row.draft.name || row.input.name }}</button>
                <span v-else>{{ row.preview?.name || row.input.name }}</span>
                <small v-if="row.preview" dir="ltr">
                  <bdi>{{ formatReleaseSize(row.preview.size, language) }}</bdi>
                  <code :title="row.preview.original">{{ row.preview.original.slice(0, 10) }}</code>
                  <template v-if="row.preview.original !== (row.hash || row.preview.hash)">
                    → <code :title="row.hash || row.preview.hash">{{ (row.hash || row.preview.hash).slice(0, 10) }}</code>
                  </template>
                  <span v-if="row.draft?.title"> · {{ titleSources[row.draft.resultSource ?? 'tmdb'] }} #{{ row.draft.title.id }} · {{ row.draft.title.title }}</span>
                </small>
                <small v-if="row.posterFailed" class="text-danger">{{ t(row.draft?.resultSource === 'tmdb' ? 'poster.noPoster' : 'poster.none') }}</small>
              </div>
              <span v-if="row.draft" class="classification">{{ categoryNames.get(row.draft.categoryId) || t('assistant.noCategory') }}</span>
              <span class="state" :class="{ 'text-danger': ['invalid','unsafe','failed'].includes(row.status), 'text-seed': row.hash }">
                {{ t(migrating ? 'seed.' + migrationStatus(row) : row.status === 'missing' && review(row) ? 'seed.review' : 'seed.' + row.status) }}
              </span>
              <button v-if="row.draft && canPublish(row)" class="btn btn-secondary" :aria-expanded="editing === i"
                :aria-label="t('common.edit') + ' ' + row.input.name" @click="editing = editing === i ? -1 : i">
                <Icon :name="editing === i ? 'ph:caret-up' : 'ph:pencil-simple'" />
              </button>
              <button v-if="downloadable(row)" class="btn btn-secondary" :disabled="demo" :aria-label="t('torrents.detail.download') + ' ' + row.input.name"
                @click="downloadOne(row)"><Icon name="ph:download-simple" /></button>
            </div>
            <SeedDraftEditor v-if="editing === i && row.draft && canPublish(row)" v-model="row.draft" :categories="categories"
              :sources="sources" @search="enrich([row.draft!], $event)" @close="editing = -1" />
          </template>
        </div>
        <ListPagination v-model:page="page" :pages="pages" compact />
        <div v-if="missing.length" class="actions publish">
          <label><input type="checkbox" :checked="selected.size === missing.length" :indeterminate="!!selected.size && selected.size < missing.length"
            @change="selectAll(($event.target as HTMLInputElement).checked)" />{{ t('torrents.table.selectAll') }} ({{ missing.length }})</label>
          <select v-model="category" class="input" :aria-label="t('common.category')">
            <option value="">{{ t('seed.bulk') }}</option>
            <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.path }}</option>
          </select>
          <button v-if="category" class="btn btn-secondary" :disabled="!selected.size" @click="applyCategory">{{ t('torrents.list.apply') }} ({{ selected.size }})</button>
          <button class="btn btn-primary" :disabled="!!category || !selected.size || chosen.some(d => !d.name.trim())" @click="publish">
            <Icon name="ph:upload-simple" />{{ t('assistant.publish') }} ({{ selected.size }})
          </button>
        </div>
        <p v-if="missing.length && selected.size" class="note mt-3"><Icon name="ph:clock" />{{ t('seed.bulkTime', { count: selected.size.toLocaleString(locale), minutes: minutes.toLocaleString(locale) }) }}</p>
        <div v-if="available.length && !demo" class="actions">
          <button class="btn btn-secondary" @click="downloadZip"><Icon name="ph:file-zip" />{{ t('torrents.detail.download') }} .zip ({{ available.length }})</button>
          <span class="note">{{ t('seed.secret') }}</span>
        </div>
      </section>
      <div v-if="busy" class="actions job" role="status">
        <Icon name="ph:circle-notch" class="animate-spin" /><span>{{ progress }}</span>
        <span v-if="publishing" class="note">{{ t('seed.keepOpen') }}</span>
        <button class="btn btn-secondary" @click="job?.abort()">{{ t('common.cancel') }}</button>
      </div>
      <p v-if="error" role="alert" class="text-danger mt-4">{{ error }}</p>
      <div v-if="(mode === 'rescue' || (migrating && replacements.length)) && !demo" class="actions mt-5">
        <button class="btn btn-secondary" @click="copyAnnounce"><Icon name="ph:copy" />{{ t(copied ? 'common.copied' : 'upload.copyAnnounce') }}</button>
        <span class="note">{{ t('seed.replace') }}</span>
      </div>
      <details class="card">
        <summary><Icon name="ph:terminal-window-duotone" />{{ t('assistant.cli.title') }}</summary>
        <p class="note mt-3">{{ t('mcp.docs.login') }}</p>
        <pre dir="ltr">node trackarr-upload.mjs auth login --url {{ origin }}</pre>
        <template v-if="migrating">
          <p class="note mt-3">{{ t('seed.migrateCli') }}</p>
          <pre dir="ltr">node trackarr-upload.mjs ./torrents --migrate --from https://old.example --url {{ origin }}</pre>
        </template>
        <pre v-else dir="ltr">node trackarr-upload.mjs ./torrents --{{ mode }} --url {{ origin }} --dry-run</pre>
        <template v-if="mode === 'cross-seed'">
          <p class="note">{{ t('seed.qbit') }}</p>
          <pre dir="ltr">node trackarr-upload.mjs ./torrents --cross-seed --matches-only --qbittorrent --url {{ origin }}</pre>
        </template>
        <div class="actions">
          <a class="btn btn-secondary" href="/tools/trackarr-upload.mjs" download>{{ t('assistant.cli.download') }}</a>
          <a :href="UPLOAD_CLI_DOCS" class="underline">{{ t('mcp.docs.cli') }}</a>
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
.destination { position:relative; isolation:isolate; color:white; background:#051224; padding:var(--pad); margin-bottom:16px; border-radius:14px; overflow:hidden; overflow-wrap:anywhere }
.destination::before { content:''; position:absolute; inset:0; z-index:-1; background:linear-gradient(90deg,#051224fa,#051224df 55%,#05122422),url('/images/federation/union.webp') right center/cover }
.destination:dir(rtl)::before { transform:scaleX(-1) }
.destination p { max-width:min(64ch,65%); margin-top:8px; line-height:1.55 }
.modes,.guide { display:grid; gap:12px; align-content:start }
.guide > p:first-child { font-size:15px; line-height:1.55; color:rgb(var(--ink)) }
.modes button { text-align:start; align-items:flex-start; border:1px solid rgb(var(--line)); border-radius:var(--room-radius,12px); padding:18px; color:rgb(var(--ink-2)) }
strong { display:block; font-size:18px; margin-bottom:6px; color:rgb(var(--ink)); letter-spacing:-.02em }
.modes button[aria-pressed=true],.modes button:hover { border-color:var(--tone); background:color-mix(in srgb,var(--tone) 6%,transparent) }
.iconify { flex:none; font-size:20px }
.modes .iconify,.guide .iconify,summary .iconify,svg { color:var(--tone) }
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
.toolbar { margin:18px 0 12px; gap:6px }
.toolbar button { padding:8px 10px; border-radius:9px; font-size:13px; color:rgb(var(--ink-2)) }
.toolbar b { font:500 12px var(--font-mono); margin-inline-start:5px }
.toolbar button[aria-pressed=true],.toolbar button:hover,.editing { background:color-mix(in srgb,var(--tone) 10%,transparent); color:var(--tone) }
.toolbar input { width:190px; margin-inline-start:auto; max-width:100% }
.enrichment { padding-block:8px }
.enrichment p { flex:1 1 270px }
.publish { margin-top:18px }
.classification { font-size:13px; color:rgb(var(--ink-2)); max-width:22%; overflow-wrap:anywhere }
.file button { overflow-wrap:anywhere; max-width:100% }
.file button:hover { text-decoration:underline }
.list { margin:14px 0; max-height:54vh; overflow:auto }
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
  .destination p { max-width:100% }
  .destination::before { opacity:.4 }
  .workspace { grid-template-columns:1fr }
  .modes button { padding:13px }
  .drop { min-height:245px; gap:12px }
  .line { flex-wrap:wrap; gap:8px }
  .toolbar input { width:100% }
  .toolbar button { flex:1 1 43%; text-align:start }
  .list:has(.editing) { max-height:80vh }
  .file { flex-basis:85% }
  .classification { max-width:50%; margin-inline-start:24px }
  .classification + .state { margin-inline-start:0 }
  .state { max-width:none; margin-inline-start:26px; flex:1 }
  select { width:100% }
  .actions .btn { flex:auto }
}
</style>
