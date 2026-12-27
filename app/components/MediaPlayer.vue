<template>
  <section class="card overflow-hidden" :aria-label="t('media.title')">
    <div v-if="loading || error || !file" class="card-body flex flex-wrap items-center gap-3" role="status">
      <p>{{ loading ? t('common.loading') : error || t('media.empty') }}</p>
      <button v-if="error" class="btn btn-secondary" @click="load">{{ t('common.refresh') }}</button>
    </div>
    <template v-else-if="menu">
      <div v-if="!busy && !session" class="card-body space-y-4">
        <label class="block">
          <span class="block text-xs text-text-muted mb-2">{{ t('media.title') }}</span>
          <select v-if="menu.files.length > 1" v-model="index" class="input w-full" dir="auto">
            <option v-for="item in menu.files" :key="item.index" :value="item.index">{{ item.name }}</option>
          </select>
          <strong v-else class="break-all font-medium">{{ file.name }}</strong>
        </label>
        <div class="flex flex-wrap gap-4 items-center justify-between">
          <div class="text-sm space-y-1">
            <p class="num">{{ formatSize(file.size) }} · {{ cost }}</p>
            <p v-if="menu.policy.percent" class="text-text-muted">{{ t('media.' + menu.policy.billing) }}</p>
          </div>
          <button class="btn btn-primary" @click="start"><Icon name="ph:play-fill" />{{ t('media.play') }}</button>
        </div>
      </div>
      <template v-else>
        <div class="relative bg-[#000] aspect-video grid place-items-center">
          <video v-if="intro" ref="opening" class="absolute inset-0 w-full h-full" playsinline
            src="/intro.mp4" @ended="skip" @error="skip" />
          <button v-if="intro" class="absolute bottom-4 end-4 btn bg-[#000]/70 text-[#fff]" @click="skip">
            {{ t('media.skip') }}<Icon name="ph:skip-forward-fill" />
          </button>
          <p v-else-if="busy" class="text-[#fff] text-sm flex items-center gap-2" role="status">
            <Icon name="ph:circle-notch" class="animate-spin" />{{ t('media.connecting') }}
          </p>
          <video v-else-if="session" ref="video" class="absolute inset-0 w-full h-full" playsinline controls
            poster="/intro.jpg"
            :src="src" :aria-label="file.name" @error="failed" @timeupdate="updateTime" @loadedmetadata="ready"
            @waiting="waiting = true" @playing="waiting = false" @canplay="waiting = false">
            <track v-if="captionUrl" :key="captionUrl" ref="captions" kind="subtitles" :label="subtitle?.label" />
          </video>
          <div v-if="waiting && session && !intro" class="absolute pointer-events-none text-[#fff]" role="status">
            <Icon name="ph:circle-notch" class="animate-spin text-3xl" :aria-label="t('common.loading')" />
          </div>
        </div>
        <div v-if="session && !intro" class="card-body space-y-3">
          <label v-if="converted && session.duration" class="flex gap-3 items-center text-xs num" dir="ltr">
            {{ clock(position) }}
            <input type="range" min="0" :max="Math.floor(session.duration)" :value="position" class="flex-1 min-w-0"
              :aria-label="t('media.seek')" @change="seek" />
            {{ clock(session.duration) }}
          </label>
          <p class="text-xs text-text-muted truncate" dir="auto">{{ file.name }}</p>
          <div class="flex flex-wrap items-end gap-3 text-xs">
            <label v-if="session.audio.length" class="flex-1 min-w-[min(100%,10rem)] space-y-1">
              <span>{{ t('media.audio') }}</span>
              <select v-model="audio" class="input w-full" :disabled="session.audio.length < 2" @change="reload()">
                <option v-for="a in session.audio" :key="a.index" :value="a.index">{{ a.label }}</option>
              </select>
            </label>
            <label v-if="session.subtitles.length" class="flex-1 min-w-[min(100%,10rem)] space-y-1">
              <span>{{ t('media.subtitles') }}</span>
              <select v-model="sub" class="input w-full" @change="reload()">
                <option :value="null">{{ t('common.disabled') }}</option>
                <option v-for="s in session.subtitles" :key="s.index" :value="s.index">{{ s.label }}</option>
              </select>
            </label>
            <button v-if="canCast" class="btn btn-secondary" @click="cast">
              <Icon name="ph:screencast" />{{ t('media.cast') }}
            </button>
            <button class="btn btn-secondary" @click="stop">{{ t('media.stop') }}</button>
          </div>
          <p v-if="castError || captionError" role="status" class="text-sm text-warning">
            {{ t(castError ? 'media.castError' : 'media.captionError') }}
          </p>
        </div>
      </template>
    </template>
  </section>
</template>

<script setup lang="ts">
import { readMediaCues } from '~/utils/mediaCues';
import { formatSize } from '~/utils/format';
import { mediaCost, type PlayerMenu, type Playback } from '~~/shared/utils/mediaPlayer';

const props = defineProps<{ hash: string }>();
const { t } = useI18n();
const url = `/api/torrents/${props.hash}/media`;
const menu = ref<PlayerMenu>();
const session = ref<Playback>();
const index = ref(0);
const file = computed(() => menu.value?.files[index.value]);
const loading = ref(true);
const error = ref('');
const busy = ref(false);
const intro = ref(false);
const opening = ref<HTMLVideoElement>();
const video = ref<HTMLVideoElement>();
const audio = ref<number>();
const sub = ref<number | null>(null);
const subtitle = computed(() => session.value?.subtitles.find(s => s.index === sub.value));
const src = ref('');
const captions = ref<HTMLTrackElement>();
const captionUrl = ref('');
watch(captionUrl, async (url, _, cleanup) => {
  const track = captions.value?.track;
  if (!url || !track) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  track.mode = 'showing';
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok || !response.body) throw new Error('Missing subtitles');
    await readMediaCues(response.body, (start, end, text) => {
      if (!controller.signal.aborted) track.addCue(new VTTCue(start, end, text));
    });
  } catch {
    if (!controller.signal.aborted) captionError.value = true;
  }
}, { flush: 'post' });
const captionError = ref(false);
const converted = ref(false);
const offset = ref(0);
const position = ref(0);
const waiting = ref(false);
const canCast = ref(false);
const castError = ref(false);
const controller = new AbortController();
let streamNumber = 0;
const cost = computed(() => {
  const { percent, billing } = menu.value!.policy;
  if (!percent) return t('media.free');
  const bytes = mediaCost(file.value!.size, percent);
  return t(billing === 'file' ? 'media.amount' : 'media.maximum', { percent, size: formatSize(bytes) });
});

async function load() {
  loading.value = true;
  error.value = '';
  try {
    menu.value = await $fetch<PlayerMenu>(url, { signal: controller.signal, retry: 0 });
    index.value = menu.value.files.reduce((largest, f, _, files) =>
      f.size > files[largest]!.size ? f.index : largest, 0);
  } catch (e) {
    error.value = t((e as {status?: number}).status === 403 ? 'media.low' : 'media.failed');
  } finally {
    loading.value = false;
  }
}

async function start() {
  busy.value = true;
  const { percent, billing, intro: showIntro } = menu.value!.policy;
  if (showIntro && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    try {
      if (!sessionStorage.getItem('trackarr.intro')) {
        sessionStorage.setItem('trackarr.intro', '1');
        intro.value = true;
        await nextTick();
        opening.value?.play().catch(skip);
      }
    } catch { intro.value = false; }
  }
  try {
    session.value = await $fetch<Playback>(url, {
      method: 'POST', body: { index: index.value, percent, billing }, signal: controller.signal,
    });
    audio.value = session.value.audio[0]?.index;
    sub.value = null;
  } catch {
    error.value = t('media.failed');
    intro.value = false;
  } finally {
    busy.value = false;
    if (!intro.value && session.value) reload(0);
  }
}

function skip() {
  if (!intro.value) return;
  opening.value?.pause();
  intro.value = false;
  if (session.value) reload(0);
}

function reload(at = position.value, force = false) {
  const current = session.value!;
  waiting.value = true;
  converted.value = force || !current.direct || (sub.value != null && sub.value >= 0);
  offset.value = converted.value ? Math.floor(at) : 0;
  position.value = at;
  captionError.value = false;
  const params = new URLSearchParams({ key: String(++streamNumber), start: String(offset.value) });
  if (audio.value != null) params.set('audio', String(audio.value));
  if (sub.value != null) params.set('sub', String(sub.value));
  const base = `/api/media/${current.id}?${params}&mode=`;
  captionUrl.value = subtitle.value && !subtitle.value.bitmap ? base + 'captions' : '';
  src.value = base + (converted.value ? 'convert' : 'original');
  nextTick(() => video.value?.play().catch(() => { /* Native controls remain available. */ }));
}

function ready() {
  const el = video.value!;
  if (!converted.value && position.value) el.currentTime = position.value;
  canCast.value = !!el.remote?.prompt;
}

function updateTime() {
  if (video.value?.readyState) position.value = offset.value + video.value.currentTime;
}

function seek(event: Event) {
  reload(Number((event.target as HTMLInputElement).value), true);
}

function clock(value: number) {
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, Math.floor(value % 60)]
    .map(v => String(v).padStart(2, '0')).join(':');
}

async function cast() {
  castError.value = false;
  try {
    await video.value!.remote.prompt();
  } catch (e) {
    castError.value = (e as Error).name !== 'NotAllowedError';
  }
}

function failed() {
  if (!session.value) return;
  if (!converted.value) return reload(position.value, true);
  stop();
  error.value = t('media.failed');
}

function stop() {
  const id = session.value?.id;
  session.value = undefined;
  opening.value?.pause();
  video.value?.pause();
  src.value = '';
  captionUrl.value = '';
  castError.value = false;
  if (id) $fetch(`/api/media/${id}`, { method: 'DELETE' }).catch(() => {});
}

onMounted(load);
onBeforeUnmount(() => {
  controller.abort();
  stop();
});
</script>
