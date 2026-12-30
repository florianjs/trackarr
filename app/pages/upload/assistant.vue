<template>
  <div class="assistant">
    <header class="heading">
      <h1>{{ t('assistant.title') }}</h1>
      <NuxtLink to="/upload" class="btn btn-secondary"><Icon name="ph:file-arrow-up-duotone" />{{ t('assistant.import') }}<Icon name="ph:arrow-up-right" /></NuxtLink>
    </header>
    <div v-if="!config" class="card p-6">
      <button class="btn btn-secondary" @click="refresh()">{{ t('torrents.list.retry') }}</button>
    </div>
    <div v-else class="grid-work" :class="{ editing: picked }">
      <section v-if="!picked" class="source card">
        <div class="drop" :class="{ dragging }" @dragover.prevent="dragging = true" @dragleave.self="dragging = false" @drop.prevent="onDrop">
          <div class="illustration" aria-hidden="true">
            <Icon name="ph:cloud-arrow-up-duotone" />
          </div>
          <h2>{{ t('assistant.drop') }}</h2>
          <div class="choices">
            <label class="btn btn-primary">
              <Icon name="ph:file-plus" />{{ t('assistant.pickFile') }}
              <input type="file" class="sr-only" @change="onPick" />
            </label>
            <label class="btn btn-secondary">
              <Icon name="ph:folder-open" />{{ t('assistant.pickFolder') }}
              <input type="file" class="sr-only" webkitdirectory multiple @change="onPick" />
            </label>
          </div>
          <p v-if="pickError" role="alert" class="text-danger text-sm">{{ pickError }}</p>
        </div>
        <div class="options">
          <label><input v-model="withShots" type="checkbox" />{{ t('assistant.capture') }}</label>
        </div>
      </section>

      <aside class="track">
        <section class="card process">
          <div v-if="picked" class="release">
            <Icon :name="picked.folder ? 'ph:folder-open-duotone' : 'ph:file-video-duotone'" />
            <div class="min-w-0">
              <h2 :title="picked.name" class="truncate">{{ picked.name }}</h2>
              <p>{{ t('assistant.fileCount', { count: picked.files.length, size: formatSize(picked.totalSize, sizeLang) }, picked.files.length) }}</p>
            </div>
            <button type="button" class="btn btn-secondary ms-auto" :disabled="publishing" @click="reset">{{ t('assistant.change') }}</button>
          </div>
          <h2 v-else><Icon name="ph:magic-wand-duotone" />{{ t('assistant.progress') }}</h2>
          <ol aria-live="polite">
            <li v-for="step in stages" :key="step.key" :class="step.state">
              <span class="symbol"><Icon :name="step.state === 'running' ? 'ph:spinner' : step.state === 'done' ? 'ph:check-bold' : step.state === 'error' ? 'ph:warning' : step.icon" :class="{ 'animate-spin': step.state === 'running' }" /></span>
              <div>
                <strong>{{ t('assistant.steps.' + step.key) }}</strong>
                <p>{{ step.detail || t('assistant.' + (step.state === 'skipped' ? 'skipped' : step.key === 'screenshots' ? 'screenshotsStepHint' : step.key + 'Hint')) }}</p>
                <progress v-if="step.key === 'hash' && step.state === 'running'" :value="hashProgress" max="100" />
              </div>
            </li>
          </ol>
          <p class="privacy"><Icon name="ph:shield-check-duotone" />{{ t('assistant.local') }}</p>
        </section>
        <UploadArtwork v-if="picked" v-model:poster="poster" v-model:banner="banner" :title="form.name"
          :category="categoryOptions.find(c => c.id === form.categoryId)?.label"
          :imdb-id="form.imdbId" :tmdb-id="form.tmdbId" @tmdb="form.tmdbId = $event" />
      </aside>

      <div v-if="picked" class="editor" :inert="publishing">
        <!-- Screenshots -->
        <div v-if="shots.length" class="card">
          <div class="card-header">
            <h3 class="text-sm font-medium text-text-primary">{{ t('assistant.screenshots') }}</h3>
          </div>
          <div class="card-body">
            <p class="text-xs text-text-muted mb-3">{{ t('assistant.screenshotsHint') }}</p>
            <div class="grid grid-cols-2 md:grid-cols-3 gap-3">
              <label
                v-for="(shot, i) in shots"
                :key="shot.url"
                class="relative block rounded overflow-hidden border cursor-pointer"
                :class="shot.selected ? 'border-text-primary' : 'border-border opacity-40'"
              >
                <img :src="shot.url" alt="" class="w-full aspect-video object-cover" />
                <input :disabled="publishing" v-model="shot.selected" type="checkbox" class="absolute top-2 start-2" :aria-label="t('assistant.useShot', { n: i + 1 })" />
              </label>
            </div>
          </div>
        </div>

        <!-- Details -->
        <div class="card">
          <div class="card-header">
            <h3 class="text-sm font-medium text-text-primary">{{ t('assistant.details') }}</h3>
          </div>
          <div class="card-body grid gap-4 md:grid-cols-2">
            <label class="block md:col-span-2">
              <span :class="labelClass">{{ t('assistant.name') }}</span>
              <input v-model="form.name" type="text" maxlength="255" :class="inputClass" />
            </label>
            <label class="block">
              <span :class="labelClass">{{ t('assistant.category') }}</span>
              <select v-model="form.categoryId" :class="inputClass">
                <option value="">{{ t('assistant.noCategory') }}</option>
                <option v-for="c in categoryOptions" :key="c.id" :value="c.id">{{ c.label }}</option>
              </select>
            </label>
            <label class="block">
              <span :class="labelClass">{{ t('assistant.language') }}</span>
              <select v-model="form.lang" :class="inputClass">
                <option v-for="l in DESCRIPTION_LANGUAGES" :key="l" :value="l">{{ languageLabel(l) }}</option>
              </select>
            </label>
            <div class="min-w-0">
              <label class="block">
                <span :class="labelClass">{{ t('assistant.releaseTitle') }}</span>
                <input v-model="form.title" type="text" :class="inputClass" @input="clearTitleMatch" />
              </label>
              <AnimationTitleLookup :key="pickToken" :title="form.title" :filename="picked.name" @pick="applyTitleMatch" />
            </div>
            <div class="grid grid-cols-3 gap-2">
              <label v-for="id in (['imdbId', 'tmdbId', 'tvdbId'] as const)" :key="id" class="block">
                <span :class="labelClass">{{ t(`assistant.ids.${id}`) }}</span>
                <input v-model="form[id]" type="text" :class="inputClass" />
              </label>
            </div>
            <div v-if="config?.tags.length" class="md:col-span-2">
              <span :class="labelClass">{{ t('assistant.tags') }}</span>
              <div class="flex flex-wrap gap-2">
                <label
                  v-for="tag in config.tags"
                  :key="tag.id"
                  class="text-xs px-2 py-1 rounded border cursor-pointer"
                  :class="form.tagIds.includes(tag.id) ? 'border-text-primary text-text-primary' : 'border-border text-text-muted'"
                >
                  <input v-model="form.tagIds" type="checkbox" :value="tag.id" class="sr-only" />
                  {{ tag.name }}
                </label>
              </div>
            </div>
            <label class="block md:col-span-2">
              <span :class="labelClass">{{ t('assistant.notes') }}</span>
              <textarea v-model="form.notes" rows="2" :class="inputClass" />
            </label>
          </div>
        </div>

        <!-- Description -->
        <div class="card">
          <div class="card-header flex items-center justify-between gap-3">
            <h3 class="text-sm font-medium text-text-primary">{{ t('assistant.description') }}</h3>
            <div class="flex items-center gap-2">
              <button v-if="descriptionEdited" type="button" class="btn-ghost text-xs px-2 py-1 rounded" @click="regenerate">
                {{ t('assistant.regenerate') }}
              </button>
              <button type="button" class="btn-ghost text-xs px-2 py-1 rounded" @click="copyDescription">
                <Icon :name="copied ? 'ph:check' : 'ph:copy'" class="align-[-2px]" />
                {{ t('assistant.copyBbcode') }}
              </button>
            </div>
          </div>
          <div class="card-body grid gap-4 preview-grid">
            <textarea
              :value="description"
              rows="13" :aria-label="t('assistant.description')"
              spellcheck="false"
              :class="inputClass"
              class="font-mono text-xs"
              @input="onDescriptionInput"
            />
            <ClientOnly>
              <div class="description-preview text-sm text-text-secondary border border-border rounded p-3 overflow-auto max-h-[28rem]" v-html="preview" />
            </ClientOnly>
          </div>
        </div>

      </div>
    <!-- CLI -->
    <details class="card cli">
      <summary>
        <Icon name="ph:terminal-window" class="text-text-muted" />
        <h3 class="text-sm font-medium text-text-primary">{{ t('assistant.cli.title') }}</h3>
        <Icon name="ph:caret-down" class="ms-auto" />
      </summary>
      <div class="card-body space-y-3 text-sm">
        <p class="text-text-muted">{{ t('assistant.cli.intro') }}</p>
        <p class="text-text-muted">{{ t('mcp.docs.login') }}</p>
        <pre dir="ltr" class="bg-bg-tertiary border border-border rounded p-3 text-xs overflow-x-auto">{{ cliLogin }}
{{ cliCommand }}</pre>
        <details>
          <summary class="cursor-pointer">{{ t('mcp.docs.legacy') }}</summary>
          <pre dir="ltr" class="bg-bg-tertiary border border-border rounded p-3 text-xs overflow-x-auto">{{ cliCommand }} --key YOUR_API_KEY</pre>
          <NuxtLink to="/integrations" class="underline underline-offset-2">{{ t('assistant.cli.apiKey') }}</NuxtLink>
        </details>
        <p class="text-xs text-text-muted">
          {{ t('assistant.cli.requirements') }}
          <a :href="UPLOAD_CLI_DOCS" class="underline underline-offset-2">{{ t('mcp.docs.cli') }}</a>
        </p>
        <a href="/tools/trackarr-upload.mjs" download class="btn inline-flex">
          <Icon name="ph:download-simple" aria-hidden="true" />{{ t('assistant.cli.download') }}
        </a>
      </div>
    </details>
    </div>
    <div v-if="picked" class="publish card">
        <div class="card-body space-y-3">
          <div v-if="published" class="p-3 rounded border border-success/30 bg-success/10 text-sm space-y-2">
            <p class="text-success font-medium">
              <Icon name="ph:check-circle" class="align-[-2px]" />
              {{ published.existing ? t('assistant.alreadyExists') : t('assistant.published') }}
            </p>
            <p v-if="artworkError" role="alert" class="text-danger">{{ artworkError }}</p>
            <p class="text-text-muted">{{ t('assistant.seedHint') }}</p>
            <div class="flex flex-wrap gap-3">
              <button type="button" class="btn btn-primary" @click="downloadTorrent">
                <Icon name="ph:download-simple" aria-hidden="true" />{{ t('assistant.download') }}
              </button>
              <NuxtLink :to="`/torrents/${published.infoHash}`" class="btn">{{ t('assistant.open') }}</NuxtLink>
            </div>
          </div>
          <template v-else>
            <p v-if="publishError" class="text-sm text-red-400">{{ publishError }}</p>
            <div class="flex flex-wrap items-center gap-3">
              <button type="button" class="btn btn-primary" :disabled="!canPublish" @click="publish">
                <Icon v-if="publishing" name="ph:spinner" class="animate-spin" aria-hidden="true" />
                <Icon v-else name="ph:paper-plane-tilt" aria-hidden="true" />
                {{ t('assistant.publish') }}
              </button>
              <button type="button" class="btn btn-secondary" :disabled="!built" @click="downloadTorrent">
                <Icon name="ph:download-simple" aria-hidden="true" />{{ t('assistant.downloadOnly') }}
              </button>
              <span v-if="steps.hash === 'running'" class="text-xs text-text-muted">{{ t('assistant.waitHash') }}</span>
            </div>
          </template>
        </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { AnimationProvider, PosterSearchResult } from '~~/shared/utils/animation';
import { UPLOAD_CLI_DOCS } from '~~/shared/utils/integrationDocs';
import { flattenCategories, categoryTree } from '~~/shared/utils/categoryTree';
import { saveUploadArtwork, type PosterChoice } from '~/utils/posterChoice';
import { toWebP } from '~/utils/webp';
import { buildDescription, formatSize } from '~~/shared/utils/release/description';
import { DESCRIPTION_LANGUAGES, isDescriptionLanguage, type DescriptionLanguage } from '~~/shared/utils/release/labels';
import { summarizeMediaInfo, type MediaSummary } from '~~/shared/utils/release/mediainfo';
import { parseReleaseName, stripVideoExtension } from '~~/shared/utils/release/releaseName';
import type { BuiltTorrent } from '~~/shared/utils/release/torrent';
import { mainVideo, releaseFromDrop, releaseFromFileList, type PickedRelease } from '~/utils/uploadAssistant/files';
import { analyzeMedia, captureScreenshots, type MediaInfoResult } from '~/utils/uploadAssistant/media';
import { hashRelease } from '~/utils/uploadAssistant/hash';

type StepState = 'idle' | 'running' | 'done' | 'skipped' | 'error';

interface AssistantConfig {
  siteName: string;
  announceUrl: string;
  source: string;
  categories: { id: string; name: string; parentId: string | null }[];
  tags: { id: string; name: string }[];
  screenshots: { host: string; maxPerUpload: number };
}

interface Shot {
  blob: Blob;
  url: string;
  selected: boolean;
}

const SCREENSHOT_COUNT = 6;

const { t, locale } = useI18n();
useHead({ title: () => t('assistant.title') });
const requestUrl = useRequestURL();

const inputClass = 'input w-full min-w-0 text-sm';
const labelClass = 'block text-xs font-medium text-text-muted mb-1';

const { data: config, refresh } = await useFetch<AssistantConfig>('/api/upload-assistant/config');

const dragging = ref(false);
const withShots = ref(true);
const pickError = ref('');
const poster = ref<PosterChoice>({ kind: 'keep' });
const banner = ref<PosterChoice>({ kind: 'keep' });
const artworkError = ref('');
const picked = shallowRef<PickedRelease | null>(null);
const steps = reactive<Record<'mediainfo' | 'screenshots' | 'hash', StepState>>({
  mediainfo: 'idle',
  screenshots: 'idle',
  hash: 'idle',
});
const mediaInfo = shallowRef<MediaInfoResult | null>(null);
const summary = computed<MediaSummary | null>(() =>
  mediaInfo.value ? summarizeMediaInfo(mediaInfo.value.json) : null
);
const mediaError = ref('');
const shots = ref<Shot[]>([]);
const shotsDetail = ref('');
const hashProgress = ref(0);
const hashError = ref('');
const built = shallowRef<BuiltTorrent | null>(null);

const stages = computed(() => [
  { key: 'mediainfo', state: steps.mediainfo, icon: 'ph:file-magnifying-glass-duotone', detail: mediaError.value },
  { key: 'screenshots', state: withShots.value ? steps.screenshots : 'skipped', icon: 'ph:images-duotone', detail: shotsDetail.value },
  { key: 'hash', state: steps.hash, icon: 'ph:file-arrow-up-duotone', detail: hashError.value || (steps.hash === 'running' ? hashProgress.value + '%' : '') },
]);

const form = reactive({
  name: '',
  title: '',
  categoryId: '',
  tagIds: [] as string[],
  imdbId: '',
  tmdbId: '',
  tvdbId: '',
  lang: (isDescriptionLanguage(locale.value) ? locale.value : 'en') as DescriptionLanguage,
  notes: '',
});

const description = ref('');
const descriptionEdited = ref(false);
const copied = ref(false);
const publishing = ref(false);
const publishError = ref('');
const published = ref<{ infoHash: string; existing: boolean } | null>(null);

const sizeLang = computed<DescriptionLanguage>(() => (isDescriptionLanguage(locale.value) ? locale.value : 'en'));

const categoryOptions = computed(() => {
  const all = config.value?.categories ?? [];
  return flattenCategories(categoryTree(all))
    .map(c => ({ id: c.id, label: c.path }))
    .sort((a, b) => a.label.localeCompare(b.label));
});

function languageLabel(code: string) {
  try {
    return new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

// Links and images to other sites: admin setting (Security tab)
const descriptionPolicy = useDescriptionPolicy();
const preview = computed(() => renderDescription(description.value, descriptionPolicy.value));

const cliLogin = `node trackarr-upload.mjs auth login --url ${requestUrl.origin}`;
const cliCommand = computed(
  () =>
    `node trackarr-upload.mjs "/path/to/release" --url ${requestUrl.origin} --lang ${form.lang}`
);

const canPublish = computed(
  () => Boolean(built.value) && !publishing.value && form.name.trim().length > 0 && steps.screenshots !== 'running'
);

const titleMatch = shallowRef<PosterSearchResult>();
let suggestedPoster: PosterChoice | undefined;

function clearTitleMatch() {
  titleMatch.value = undefined;
  if (toRaw(poster.value) === suggestedPoster) poster.value = { kind: 'keep' };
  suggestedPoster = undefined;
}

function applyTitleMatch(source: AnimationProvider, item: PosterSearchResult) {
  if (publishing.value) return;
  clearTitleMatch();
  form.title = item.title;
  titleMatch.value = item;
  if (item.hasPoster && poster.value.kind === 'keep') {
    suggestedPoster = { kind: source, providerId: item.id, label: item.title };
    poster.value = suggestedPoster;
  }
}

// Description follows the inputs until edited by hand
function generate(): string {
  if (!picked.value) return '';
  const release = parseReleaseName(picked.value.name);
  release.year ??= titleMatch.value?.year ?? null;
  return buildDescription({
    lang: form.lang,
    title: form.title || release.title,
    release,
    summary: summary.value,
    mediaInfoText: mediaInfo.value?.text,
    files: picked.value.folder
      ? picked.value.files.map((f) => ({ path: f.path.join('/'), size: f.file.size }))
      : [],
    notes: form.notes || titleMatch.value?.overview,
  });
}

watchEffect(() => {
  const next = generate();
  if (!descriptionEdited.value) description.value = next;
});

function onDescriptionInput(event: Event) {
  description.value = (event.target as HTMLTextAreaElement).value;
  descriptionEdited.value = true;
}

function regenerate() {
  descriptionEdited.value = false;
  description.value = generate();
}

async function copyDescription() {
  try {
    await navigator.clipboard.writeText(description.value);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  } catch {
    // Clipboard refused: the text stays selectable
  }
}

// A dropped folder is read asynchronously: any later choice makes it stale
let pickToken = 0;

async function onPick(event: Event) {
  pickToken++;
  const input = event.target as HTMLInputElement;
  if (input.files?.length) start(releaseFromFileList(input.files));
  input.value = '';
}

async function onDrop(event: DragEvent) {
  dragging.value = false;
  if (!event.dataTransfer) return;
  const token = ++pickToken;
  const release = await releaseFromDrop(event.dataTransfer).catch(() => null);
  // Another file was picked meanwhile, or a release is already in progress
  if (token !== pickToken || picked.value) return;
  start(release);
}

function reset() {
  // Stop reading the files of the release being replaced
  pickToken++;
  pickError.value = '';
  clearTitleMatch();
  poster.value = { kind: 'keep' };
  banner.value = { kind: 'keep' };
  artworkError.value = '';
  Object.assign(form, { imdbId: '', tmdbId: '', tvdbId: '', categoryId: '', tagIds: [], notes: '' });
  hashAbort?.abort();
  hashAbort = null;
  for (const s of shots.value) URL.revokeObjectURL(s.url);
  picked.value = null;
  mediaInfo.value = null;
  shots.value = [];
  built.value = null;
  published.value = null;
  publishError.value = '';
  mediaError.value = '';
  hashError.value = '';
  shotsDetail.value = '';
  hashProgress.value = 0;
  descriptionEdited.value = false;
  Object.assign(steps, { mediainfo: 'idle', screenshots: 'idle', hash: 'idle' });
}

function start(release: PickedRelease | null) {
  if (!release || !config.value || (!release.folder && /\.torrent$/i.test(release.name))) {
    pickError.value = t('assistant.invalidFile');
    return;
  }
  reset();
  picked.value = release;
  const parsed = parseReleaseName(release.name);
  form.name = release.folder ? release.name : stripVideoExtension(release.name);
  form.title = parsed.title;
  void runMedia(release).finally(() => runHash(release));
}

// Work for a release the user replaced ("Change") must not touch the page:
// every write after an await checks the release is still the one shown
const isCurrent = (release: PickedRelease) => picked.value === release;

async function runMedia(release: PickedRelease) {
  const video = mainVideo(release);
  if (!video) {
    steps.mediainfo = 'skipped';
    steps.screenshots = 'skipped';
    return;
  }
  steps.mediainfo = 'running';
  try {
    const result = await analyzeMedia(video);
    if (!isCurrent(release)) return;
    mediaInfo.value = result;
    steps.mediainfo = 'done';
  } catch (err) {
    if (!isCurrent(release)) return;
    steps.mediainfo = 'error';
    mediaError.value = t('upload.mediaFailed');
    console.error('[Upload assistant] MediaInfo failed:', err);
  }

  const duration = summary.value?.duration;
  if (!duration || !withShots.value) {
    steps.screenshots = 'skipped';
    return;
  }
  steps.screenshots = 'running';
  try {
    const result = await captureScreenshots(video, duration, SCREENSHOT_COUNT, (done, engine) => {
      if (isCurrent(release)) shotsDetail.value = t(`assistant.engine.${engine}`, { done, total: SCREENSHOT_COUNT });
    });
    if (!isCurrent(release)) return;
    shots.value = result.shots.map((blob) => ({
      blob,
      url: URL.createObjectURL(blob),
      selected: true,
    }));
    shotsDetail.value = t(`assistant.engine.${result.engine}`, { done: result.shots.length, total: SCREENSHOT_COUNT });
    steps.screenshots = 'done';
  } catch (err) {
    if (!isCurrent(release)) return;
    steps.screenshots = 'error';
    shotsDetail.value = t('upload.captureFailed');
    console.error('[Upload assistant] Screenshots failed:', err);
  }
}

let hashAbort: AbortController | null = null;

async function runHash(release: PickedRelease) {
  if (!config.value || !isCurrent(release)) return;
  hashAbort = new AbortController();
  const { signal } = hashAbort;
  steps.hash = 'running';
  try {
    const result = await hashRelease(release, {
      announce: config.value.announceUrl,
      source: config.value.source,
      signal,
      onProgress: (done, total) => {
        if (isCurrent(release)) hashProgress.value = Math.floor((done / total) * 100);
      },
    });
    if (!isCurrent(release)) return;
    built.value = result;
    steps.hash = 'done';
  } catch (err) {
    if (!isCurrent(release) || signal.aborted) return;
    steps.hash = 'error';
    hashError.value = t('upload.hashFailed');
    console.error('[Upload assistant] Hashing failed:', err);
  }
}

function torrentFileName() {
  return `${(form.name || picked.value?.name || 'release').replace(/[\\/:*?"<>|]+/g, '_')}.torrent`;
}

function downloadTorrent() {
  if (!built.value) return;
  const url = URL.createObjectURL(new Blob([built.value.torrent as Uint8Array<ArrayBuffer>], { type: 'application/x-bittorrent' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = torrentFileName();
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function publish() {
  if (!built.value || !canPublish.value || published.value) return;
  publishing.value = true;
  publishError.value = '';
  try {
    const body = new FormData();
    for (const shot of shots.value.filter(s => s.selected)) {
      body.append('screenshot', await toWebP(shot.blob, 'shot'));
    }
    if (!built.value) return;
    body.append('torrent', new Blob([built.value.torrent as Uint8Array<ArrayBuffer>]), torrentFileName());
    body.append('name', form.name.trim());
    body.append('description', description.value);
    if (form.categoryId) body.append('categoryId', form.categoryId);
    if (form.tagIds.length) body.append('tags', JSON.stringify(form.tagIds));
    for (const id of ['imdbId', 'tmdbId', 'tvdbId'] as const) if (form[id].trim()) body.append(id, form[id].trim());
    const result = await $fetch<{ message?: string; data: { infoHash: string } }>('/api/torrents', {
      method: 'POST',
      body,
    });
    const existing = result.message === 'Torrent already exists';
    if (!existing) {
      notifyTrophyProgress();
      artworkError.value = await saveUploadArtwork(result.data.infoHash, poster.value, banner.value, t);
    }
    published.value = { infoHash: result.data.infoHash, existing };
  } catch (err: any) {
    publishError.value = t(uploadFailureKey(err.statusCode));
  } finally {
    publishing.value = false;
  }
}

onBeforeUnmount(() => {
  reset();
});
</script>

<style scoped>
.assistant { --tone:var(--site-tone,rgb(var(--ink))); --pad:clamp(16px,1.6vw,26px); container:assistant / inline-size; padding-bottom:30px }
.heading,.choices,.release,.process h2,.options label,.cli summary,.privacy,.process li { display:flex; align-items:center; gap:12px }
.heading { justify-content:space-between; margin-bottom:22px; flex-wrap:wrap }
h1 { font:600 clamp(26px,2.4vw,36px)/1.16 var(--display,var(--font-heading)); letter-spacing:-.04em }
.heading .btn { font-size:13px }
.heading .iconify:first-child,.process h2 .iconify,.release > .iconify,.cli summary .iconify:first-child,.privacy .iconify { font-size:21px; color:var(--tone); flex:none }
.grid-work,.editor,.track { display:grid; gap:20px; min-width:0; align-content:start }
.grid-work { grid-template-columns:minmax(0,1.65fr) minmax(340px,1fr); column-gap:clamp(18px,2vw,32px) }
.card,.editor > * { min-width:0 }
.source { display:flex; flex-direction:column; padding:10px }
.drop { flex:1; position:relative; isolation:isolate; display:grid; justify-items:center; align-content:center; text-align:center; gap:22px; min-height:340px; padding:32px 18px; border:1px dashed color-mix(in srgb,var(--tone) 40%,transparent); border-radius:max(5px,calc(var(--room-radius,12px) - 5px)); overflow:hidden; background:radial-gradient(ellipse at 50% 32%,color-mix(in srgb,var(--tone) 13%,transparent),transparent 67%) }
.drop::before { content:''; position:absolute; inset:0; z-index:-1; background:radial-gradient(var(--tone) .9px,transparent 1px) center/14px 14px; opacity:.17; mask-image:linear-gradient(black,transparent 86%) }
.drop.dragging { border-color:var(--tone); background-color:rgb(var(--ink)/.07) }
.drop.dragging > * { pointer-events:none }
.illustration { display:grid; place-items:center; width:86px; height:86px; color:var(--tone); font-size:46px; border-radius:23px; border:1px solid color-mix(in srgb,currentColor 36%,transparent); background:linear-gradient(145deg,color-mix(in srgb,currentColor 24%,transparent),color-mix(in srgb,currentColor 3%,transparent)); transform:rotate(-6deg) }
@media(prefers-reduced-motion:no-preference) {
  .illustration { transition:transform .28s ease }
  .drop:is(:hover,.dragging) .illustration { transform:translateY(-4px) rotate(0) }
}
.drop h2 { font:600 clamp(19px,2vw,26px)/1.2 var(--display,var(--font-heading)); letter-spacing:-.035em }
.choices { flex-wrap:wrap; justify-content:center }
.choices label { min-height:43px; cursor:pointer; padding-inline:20px }
.choices label:focus-within { outline:2px solid var(--tone); outline-offset:3px }
.options { display:flex; align-items:start; gap:9px 24px; flex-wrap:wrap; padding:18px 10px 9px; font-size:13px; color:rgb(var(--ink-2)) }
.options label { gap:8px; cursor:pointer }
.options input { width:16px; height:16px; accent-color:var(--tone); flex:none }
.process { padding:var(--pad) }
.process h2 { font:600 19px/1.3 var(--display,var(--font-heading)); letter-spacing:-.02em }
.process .release h2 { display:block; font-size:16px }
.release > .iconify { font-size:30px }
.release button { font-size:12px }
.process ol { margin:22px 0 }
.process li { position:relative; align-items:start; padding-bottom:24px; font-size:14px }
.process li:last-child { padding-bottom:0 }
.process li:not(:last-child)::before { content:''; position:absolute; inset-inline-start:19px; top:40px; bottom:0; width:1px; background:rgb(var(--line-strong)) }
.process strong { font-weight:600 }
.symbol { flex:none; display:grid; place-items:center; width:40px; height:40px; border-radius:50%; font-size:20px; color:var(--tone); background:color-mix(in srgb,currentColor 10%,transparent) }
.process p { font-size:13px; color:rgb(var(--ink-2)); line-height:1.55; margin-top:4px; overflow-wrap:anywhere }
.process .skipped { opacity:.63 }
.done .symbol { color:rgb(var(--seed)) }
.error .symbol,.error p { color:rgb(var(--danger)) }
.process li div { flex:1; min-width:0 }
progress { accent-color:var(--tone); height:7px; width:100% }
.privacy { padding-top:18px; border-top:1px solid rgb(var(--line)); align-items:start }
.cli { grid-column:1/-1 }
.cli summary { cursor:pointer; padding:16px var(--pad) }
.cli summary::-webkit-details-marker { display:none }
.cli[open] summary .iconify:last-child { transform:rotate(180deg) }
.cli .card-body { border-top:1px solid rgb(var(--line)) }
.editing .track { grid-column:2; grid-row:1 }
.editing .editor { grid-column:1; grid-row:1 }
.editor .card-header { flex-wrap:wrap; padding:16px var(--pad) }
.editor h3 { font:600 17px/1.3 var(--display,var(--font-heading)) }
.editor .card-body { padding:var(--pad) }
.editor label { min-width:0 }
.editor label > span { color:rgb(var(--ink-2)); font-size:13px; margin-bottom:7px }
.description-preview { overflow-wrap:anywhere; background:rgb(var(--bg)/.45) }
.publish { position:sticky; z-index:12; bottom:10px; margin-top:20px; background:rgb(var(--surface)/.93); backdrop-filter:blur(18px) }
.publish .card-body { padding:14px }
.publish .card-body > .flex { flex-direction:row-reverse }
.publish .btn { min-height:40px; font-size:13px }
@container assistant (max-width:890px) {
  .grid-work { display:flex; flex-direction:column; gap:16px }
  .drop { min-height:280px }
  .publish .card-body > .flex { gap:6px; justify-content:center }
  .publish .btn { flex:auto; font-size:12px; padding-inline:10px }
  .choices { gap:8px }
  .choices label { font-size:13px; padding-inline:12px }
  .options label { align-items:start }
}

.description-preview :deep(img) {
  max-width: 100%;
  display: inline-block;
  margin: 0.25rem;
  border-radius: 4px;
}
.description-preview :deep(ul) {
  list-style: revert;
  padding-inline-start: 1.25rem;
}
.description-preview :deep(details) {
  border: 1px solid rgb(var(--line));
  border-radius: 4px;
  padding: 0.5rem 0.75rem;
  margin-bottom: 0.5rem;
}
.description-preview :deep(summary) {
  cursor: pointer;
  font-weight: 600;
}
.description-preview :deep(pre) {
  overflow-x: auto;
  font-size: 0.75em;
}
</style>
