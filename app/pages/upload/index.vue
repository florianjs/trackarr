<script setup lang="ts">
import { flattenCategories } from '~~/shared/utils/categoryTree';
import { saveUploadArtwork, type PosterChoice } from '~/utils/posterChoice';
import { parseMediaIds } from '~~/shared/utils/mediaIds';

interface CategoryNode { id: string; name: string; subcategories?: CategoryNode[] }
interface TorrentResult {
  data: { infoHash: string; name: string; size: number; isApproved?: boolean; madePrivate?: boolean };
}

const { t } = useI18n();
const demo = useDemoMode();
useHead({ title: () => t('upload.title') });
const { data: categories } = await useSharedFetch<CategoryNode[]>('/api/categories');
const categoryId = ref('');
const subcategoryId = ref('');
const category = computed(() => categories.value?.find(c => c.id === categoryId.value));
const selectedCategoryId = computed(() => subcategoryId.value || categoryId.value);
const selectedFile = ref<File | null>(null);
const dragging = ref(false);
const fileInput = ref<HTMLInputElement>();
const customName = ref('');
const description = ref('');
const mediaIds = ref({ imdbId: '', tmdbId: '', tvdbId: '' });
const sourceHash = useRoute().query.version;
const source = ref('');
if (typeof sourceHash === 'string' && /^[a-f0-9]{40}$/.test(sourceHash)) {
  const {data} = await useFetch('/api/torrents/'+sourceHash, {query:{commentsPage:1}});
  const original = data.value;
  if (original?.isApproved) {
    source.value = original.name;
    for (const key of ['imdbId','tmdbId','tvdbId'] as const) mediaIds.value[key] = String(original[key] ?? '');
    const selected = flattenCategories(categories.value ?? []).find(c => c.id === original.categoryId);
    if (selected) {
      categoryId.value = selected.ancestors[0] ?? selected.id;
      subcategoryId.value = selected.depth ? selected.id : '';
    }
  }
}
const invalidIds = computed(() => parseMediaIds(mediaIds.value).invalid);
const poster = ref<PosterChoice>({ kind: 'keep' });
const banner = ref<PosterChoice>({ kind: 'keep' });
const title = computed(() => customName.value.trim() || selectedFile.value?.name.replace(/\.torrent$/i, '') || '');
const posterError = ref('');
const error = ref('');
const result = ref<TorrentResult>();
const isUploading = ref(false);
const config = useRuntimeConfig();
const announceUrl = ref('');
const revealed = ref(false);
const announceCopied = ref(false);
const announceFailed = ref(false);
let timer: ReturnType<typeof setTimeout>;
async function loadAnnounce() {
  announceFailed.value = false;
  try {
    const { passkey } = await $fetch<{ passkey: string }>('/api/auth/passkey');
    const url = new URL(config.public.trackerHttpUrl as string);
    url.searchParams.set('passkey', passkey);
    announceUrl.value = url.toString();
  } catch {
    announceFailed.value = true;
  }
}
onMounted(loadAnnounce);
onUnmounted(() => clearTimeout(timer));
async function copyAnnounce() {
  try {
    await navigator.clipboard.writeText(announceUrl.value);
    announceCopied.value = true;
    clearTimeout(timer);
    timer = setTimeout(() => (announceCopied.value = false), 2000);
  } catch {
    revealed.value = true;
    error.value = t('upload.copyFailed');
  }
}

function choose(files?: FileList | null) {
  dragging.value = false;
  if (!files?.length || isUploading.value) return;
  const file = files[0]!;
  selectedFile.value = null;
  if (files.length !== 1 || !/\.torrent$/i.test(file.name) || !file.size) {
    error.value = t('upload.selectTorrentFile');
  } else if (file.size >= 5 * 1024 * 1024) {
    error.value = t('upload.limit');
  } else {
    selectedFile.value = file;
    error.value = '';
  }
  if (fileInput.value) fileInput.value.value = '';
}

async function upload() {
  if (!selectedFile.value || isUploading.value || invalidIds.value.length) return;
  isUploading.value = true;
  error.value = '';
  const posterChoice = poster.value;
  const bannerChoice = banner.value;
  try {
    const formData = new FormData();
    formData.append('torrent', selectedFile.value);
    if (source.value && typeof sourceHash === 'string') formData.append('versionOf', sourceHash);
    if (selectedCategoryId.value) {
      formData.append('categoryId', selectedCategoryId.value);
    }
    if (description.value) {
      formData.append('description', description.value);
    }
    if (customName.value.trim()) {
      formData.append('name', customName.value.trim());
    }
    for (const [key, value] of Object.entries(mediaIds.value)) {
      if (value.trim()) formData.append(key, value.trim());
    }

    const response = await $fetch<TorrentResult>('/api/torrents', {
      method: 'POST',
      body: formData,
    });

    // A duplicate may be someone else's upload. Never replace its artwork.
    if (response.data.isApproved !== undefined) {
      posterError.value = await saveUploadArtwork(response.data.infoHash, posterChoice, bannerChoice, t);
    }
    if (response.data.isApproved) notifyTrophyProgress();
    result.value = response;
    await nextTick();
    window.scrollTo(0, 0);
  } catch (err) {
    error.value = t(uploadFailureKey((err as { statusCode?: number }).statusCode));
  } finally {
    isUploading.value = false;
  }
}
</script>

<template>
  <div class="workspace">
    <div v-if="result" class="outcome card">
      <Icon :name="result.data.isApproved === undefined ? 'ph:info-duotone' : 'ph:check-circle-duotone'" />
      <h1>{{ t(result.data.isApproved === undefined ? 'upload.duplicate' : result.data.isApproved ? 'upload.successHint' : 'torrents.table.pending') }}</h1>
      <p class="break-words">{{ result.data.name }} · {{ formatSize(result.data.size) }}</p>
      <code class="break-all">{{ result.data.infoHash }}</code>
      <p v-if="!demo && result.data.isApproved !== undefined">{{ t('upload.seed') }}</p>
      <p v-if="posterError" role="alert" class="text-danger">{{ posterError }}</p>
      <div class="flex flex-wrap justify-center gap-3">
        <NuxtLink to="/torrents" class="btn btn-secondary">{{ t('torrents.list.title') }}</NuxtLink>
        <TorrentDownload v-if="result.data.isApproved" :hash="result.data.infoHash" class="btn btn-secondary">
          <Icon name="ph:download-simple" />.torrent
        </TorrentDownload>
        <NuxtLink :to="`/torrents/${result.data.infoHash}`" class="btn btn-primary">{{ t('upload.viewDetails') }}</NuxtLink>
      </div>
    </div>

    <template v-else>
      <header class="heading">
        <h1>{{ t('upload.title') }}</h1>
        <NuxtLink :to="{ path: '/upload/cross-seed', query: { bulk: '1' } }" class="btn btn-secondary ms-auto">
          <Icon name="ph:files-duotone" />{{ t('seed.bulkTitle') }}
        </NuxtLink>
        <NuxtLink to="/upload/cross-seed" class="btn btn-secondary">
          <Icon name="ph:git-fork-duotone" />{{ t('seed.title') }}
        </NuxtLink>
        <NuxtLink to="/upload/assistant" class="btn btn-secondary">
          <Icon name="ph:magic-wand-duotone" />{{ t('assistant.entry') }}<Icon name="ph:arrow-up-right" class="rtl:-scale-x-100" />
        </NuxtLink>
      </header>

      <div class="columns" :inert="isUploading">
        <div class="fields">
          <div class="drop" :class="{ dragging, ready: selectedFile }"
            @drop.prevent="choose($event.dataTransfer?.files)" @dragover.prevent="dragging = true" @dragleave="dragging = false">
            <input ref="fileInput" type="file" accept=".torrent" hidden @change="choose(fileInput?.files)" />
            <button type="button" class="pick" @click="fileInput?.click()">
              <span class="file-icon"><Icon :name="selectedFile ? 'ph:check-circle-duotone' : 'ph:file-arrow-up-duotone'" /></span>
              <span class="min-w-0">
                <strong class="block truncate">{{ selectedFile?.name || t('upload.dropFile') }}</strong>
                <span v-if="selectedFile">{{ formatSize(selectedFile.size) }} · {{ t('upload.replace') }}</span>
                <span v-else>{{ t('upload.orBrowse') }}</span>
              </span>
              <small v-if="!selectedFile">{{ t('upload.limit') }}</small>
            </button>
            <button v-if="selectedFile" type="button" class="clear" :aria-label="t('common.remove')" @click="selectedFile = null; error = ''">
              <Icon name="ph:x-bold" />
            </button>
          </div>
          <section class="card info">
            <h2><Icon name="ph:note-pencil-duotone" />{{ t('upload.details') }}</h2>
            <div v-if="source" class="rounded-xl border border-border p-4 bg-bg-tertiary text-sm">
              <strong class="block break-words">{{ t('torrents.detail.addVersion') }} · {{ source }}</strong>
              <p class="mt-1 text-text-secondary">{{ t('torrents.detail.versionHint') }}</p>
            </div>
            <label>{{ t('upload.displayName') }}
              <input v-model="customName" class="input" type="text" maxlength="255" :placeholder="t('upload.displayNamePlaceholder')" />
            </label>
            <div class="taxonomy">
              <label>{{ t('common.category') }}
                <select v-model="categoryId" class="input" @change="subcategoryId = ''">
                  <option value="">{{ t('upload.selectCategory') }}</option>
                  <option v-for="cat in categories" :key="cat.id" :value="cat.id">{{ cat.name }}</option>
                </select>
              </label>
              <label>{{ t('upload.subcategory') }}
                <select v-model="subcategoryId" class="input" :disabled="!category?.subcategories?.length">
                  <option value="">—</option>
                  <option v-for="sub in flattenCategories(category?.subcategories ?? [])" :key="sub.id" :value="sub.id">{{ sub.path }}</option>
                </select>
              </label>
            </div>
            <DescriptionEditor v-model="description" class="description" />
            <details :open="!!source">
              <summary>
                <Icon name="ph:link-simple" />{{ t('mediaIds.label') }}
                <span class="ms-auto">{{ t('mediaIds.services') }}</span><Icon name="ph:caret-down" />
              </summary>
              <MediaIdsFields v-model="mediaIds" hide-title class="pt-3" />
            </details>
          </section>
        </div>

        <aside>
          <UploadArtwork v-model:poster="poster" v-model:banner="banner" :title="title" :category="category?.name"
            :imdb-id="mediaIds.imdbId" :tmdb-id="mediaIds.tmdbId" @tmdb="mediaIds.tmdbId = $event" />

          <section class="card announce">
            <h2><Icon name="ph:lock-key-duotone" />{{ t('upload.announceUrlLabel') }}</h2>
            <button v-if="announceFailed" class="btn btn-secondary" @click="loadAnnounce">{{ t('torrents.list.retry') }}</button>
            <div v-else class="address">
              <input :value="announceUrl" readonly dir="ltr" :type="revealed ? 'text' : 'password'" autocomplete="off"
                :aria-label="t('upload.announceUrl')" @focus="($event.target as HTMLInputElement).select()" />
              <button type="button" :aria-label="t('upload.reveal')" :aria-pressed="revealed" @click="revealed = !revealed">
                <Icon :name="revealed ? 'ph:eye-slash' : 'ph:eye'" />
              </button>
              <button type="button" :disabled="!announceUrl" :title="t('upload.copyAnnounce')" @click="copyAnnounce">
                <Icon :name="announceCopied ? 'ph:check-bold' : 'ph:copy'" />
                <span aria-live="polite">{{ t(announceCopied ? 'common.copied' : 'common.copy') }}</span>
              </button>
            </div>
            <p class="hint">{{ t('upload.announceHint') }}</p>
          </section>
        </aside>
      </div>
      <div class="submit-bar" :aria-busy="isUploading">
        <p v-if="error || invalidIds.length" role="alert" class="text-danger">
          {{ error || t('upload.badId', { ids: invalidIds.join(', ') }) }}
        </p>
        <span v-else class="status">
          <Icon :name="selectedFile ? 'ph:check-circle-fill' : 'ph:file'" :class="{ 'text-seed': selectedFile }" />
          <span class="truncate">{{ selectedFile?.name || t('upload.selectTorrentFile') }}</span>
        </span>
        <NuxtLink v-if="!isUploading" class="btn btn-ghost ms-auto" to="/torrents">{{ t('common.cancel') }}</NuxtLink>
        <button type="button" class="btn btn-primary" :disabled="!selectedFile || isUploading || !!invalidIds.length" @click="upload">
          <Icon v-if="isUploading" name="ph:circle-notch" class="animate-spin" />
          <Icon v-else name="ph:upload-simple-bold" />
          {{ t(isUploading ? 'upload.processing' : 'upload.submit') }}
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.workspace { --tone:var(--site-tone,rgb(var(--ink))); --pad:clamp(16px,1.55vw,24px); container:upload / inline-size; padding-bottom:18px; font-size:14px }
.heading,.submit-bar,.status,.pick,.drop,h2,summary,.address,.address button { display:flex; align-items:center; gap:10px }
.heading { justify-content:space-between; margin-bottom:22px; flex-wrap:wrap }
h1 { font:600 clamp(26px,2.4vw,36px)/1.16 var(--display,var(--font-heading)); letter-spacing:-.04em }
.heading .btn { font-size:13px }
.heading .iconify:first-child,h2 .iconify,.status,.address button:last-child { color:var(--tone) }
.heading .iconify:first-child,h2 .iconify { font-size:21px }
.columns,.fields,aside,.info,.announce,.taxonomy { display:grid; min-width:0; align-content:start; gap:20px }
.columns { grid-template-columns:minmax(0,1.65fr) minmax(340px,1fr); gap:clamp(18px,2vw,32px) }
.card { padding:var(--pad); min-width:0 }
h2 { font:600 18px/1.3 var(--display,var(--font-heading)); letter-spacing:-.025em }
.drop { position:relative; isolation:isolate; overflow:hidden; min-width:0; border-radius:var(--room-radius,10px); color:var(--tone); border:1px dashed color-mix(in srgb,currentColor 48%,transparent); background:linear-gradient(115deg,color-mix(in srgb,currentColor 10%,transparent),transparent),rgb(var(--surface)/.55); transition:background-color .2s,border-color .2s }
.drop::before { content:''; position:absolute; inset:0; background:radial-gradient(currentColor 1px,transparent 1.1px) 0 0/14px 14px; opacity:.2; z-index:-1; mask-image:linear-gradient(90deg,transparent 40%,black) }
.drop:hover,.drop.dragging,.drop:focus-within { border-color:currentColor; background-color:color-mix(in srgb,currentColor 10%,rgb(var(--surface))) }
.drop.ready { color:rgb(var(--seed)); border-style:solid }
.pick { flex:1; padding:var(--pad); gap:20px; min-width:0; min-height:116px; text-align:start }
.pick > * { pointer-events:none }
.file-icon { display:grid; place-items:center; flex:none; width:60px; height:64px; font-size:36px; border-radius:16px; background:linear-gradient(145deg,color-mix(in srgb,currentColor 17%,transparent),transparent); border:1px solid color-mix(in srgb,currentColor 22%,transparent); transform:rotate(-6deg) }
.pick strong { color:rgb(var(--ink)); font-size:17px; font-weight:600; margin-bottom:4px }
.pick small { margin-inline-start:auto; font:12px var(--font-mono); color:rgb(var(--ink-2)); white-space:nowrap }
.clear { padding:14px; margin-inline-end:8px }
.taxonomy { grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px }
.info label,.description :deep(label) { display:block; font-size:13px; font-weight:500; color:rgb(var(--ink-2)); margin:0; min-width:0 }
.info label .input { margin-top:7px; height:40px; width:100%; text-overflow:ellipsis }
.input:disabled { opacity:.5 }
.description :deep(textarea) { font-size:14px; font-weight:400; resize:vertical; min-height:130px; border-start-start-radius:0; border-start-end-radius:0 }
.description :deep(label + div button[aria-pressed=true]) { color:var(--tone); background:color-mix(in srgb,var(--tone) 12%,transparent) }
.description :deep(.toolbar-btn) { height:29px; width:29px; font-size:16px }
details { border-top:1px solid rgb(var(--line)); padding-top:16px }
summary { cursor:pointer; font-weight:500; font-size:13px }
summary::-webkit-details-marker { display:none }
summary span,.hint { font-weight:400; color:rgb(var(--ink-2)); font-size:12px }
details[open] summary .iconify:last-child { transform:rotate(180deg) }
.announce { gap:12px }
.address { border:1px solid rgb(var(--line)); padding:3px; border-radius:9px; background:rgb(var(--bg)/.6); gap:2px }
.address input { width:0; flex:1; font-size:13px; padding-inline:9px; background:transparent; color:rgb(var(--ink-2)) }
.address button { padding:8px; border-radius:6px; gap:6px; font-size:13px }
.address button:hover { background:rgb(var(--ink)/.08) }
.address .iconify { font-size:17px }
.submit-bar { position:sticky; z-index:12; bottom:10px; margin-top:20px; border:1px solid rgb(var(--line-strong)/.8); border-radius:var(--room-radius,10px); padding:12px 14px; background:rgb(var(--surface)/.91); backdrop-filter:blur(20px) saturate(140%) }
.submit-bar .btn { flex:none; min-height:40px; padding-inline:20px }
.submit-bar .btn:disabled { opacity:.5 }
.submit-bar p { font-size:13px; overflow-wrap:anywhere }
.status { min-width:0; margin-inline-end:auto; font-size:13px; color:rgb(var(--ink-2)) }
.status .iconify { font-size:19px; flex:none }
.outcome { max-width:660px; margin:6vh auto; text-align:center; padding:clamp(22px,4vw,60px); display:grid; gap:18px; justify-items:center; color:rgb(var(--ink-2)) }
.outcome > .iconify { font-size:56px; color:var(--tone) }
.outcome h1 { color:rgb(var(--ink)); font-size:26px }
.outcome > * { min-width:0; max-width:100% }
@media(prefers-reduced-motion:no-preference) {
  .file-icon { transition:transform .2s }
  .pick:hover .file-icon,.dragging .file-icon { transform:rotate(0) translateY(-3px) }
}
@container upload (max-width:890px) {
  .columns { grid-template-columns:minmax(0,1fr) }
  .pick { min-height:100px }
}
@container upload (max-width:540px) {
  .heading { margin-bottom:16px }
  .pick { gap:12px; font-size:12px }
  .pick strong { font-size:14px; white-space:normal; overflow-wrap:anywhere }
  .file-icon { width:42px; height:48px; font-size:26px; border-radius:11px }
  .pick small,summary span { display:none }
  .taxonomy { grid-template-columns:1fr }
  .columns,.fields,aside,.info { gap:16px }
  .description :deep(> div:first-child),.description :deep(> div:first-child > div) { flex-wrap:wrap; gap:6px }
  .submit-bar { flex-wrap:wrap; padding:10px; gap:6px; bottom:max(6px,env(safe-area-inset-bottom)) }
  .status,.submit-bar p { width:100%; font-size:12px }
  .submit-bar .btn { flex:1 0 auto; padding-inline:10px; font-size:13px }
}
</style>
