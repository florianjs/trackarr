<template>
  <section ref="stage" class="stage" :class="{ quiet: !shown, resting: !session, sound }" :aria-label="t('media.title')"
    @pointermove="wake" @focusin="wake" @keydown="shortcut">
    <img v-if="!session || sound" class="backdrop" :class="{ dim: busy || sound }" :src="art" alt="" />

    <div v-if="loading || error || !file" class="message" role="status">
      <Icon v-if="!loading" name="ph:warning-circle" class="text-3xl" />
      <p>{{ loading ? t('common.loading') : error || t('media.empty') }}</p>
      <button v-if="error" type="button" class="again" @click="load"><Icon name="ph:arrow-clockwise" />{{ t('common.refresh') }}</button>
    </div>
    <MediaStart v-else-if="!busy && !session && menu" v-model="index" :menu="menu" @play="start" />
    <template v-else-if="intro">
      <video ref="opening" class="screen" playsinline src="/intro.mp4" @ended="skip" @error="skip" />
      <button type="button" class="again skip" @click="skip">{{ t('media.skip') }}<Icon name="ph:skip-forward-fill" /></button>
    </template>
    <div v-else-if="busy" class="message" role="status">
      <span class="beam" aria-hidden="true" />
      <p class="connecting">{{ t('media.connecting') }}</p>
    </div>

    <template v-else-if="session">
      <video ref="video" class="screen" playsinline :src="src || undefined" :aria-label="title" @click="tap" @dblclick="fullscreen"
        @error="failed" @timeupdate="updateTime" @progress="updateTime" @loadedmetadata="ready" @waiting="waiting = true"
        @playing="playing" @canplay="waiting = false" @pause="paused = true" @ended="finished = true"
        @webkitbeginfullscreen="nativeCaptions(true)" @webkitendfullscreen="nativeCaptions(false)">
        <track v-if="captionUrl" :key="captionUrl" ref="captions" kind="subtitles" :label="subtitle?.label" />
      </video>
      <img v-if="sound && poster" class="cover" :src="poster" alt="" />
      <div ref="caption" class="caption" dir="auto" />

      <div v-if="waiting && !finished" class="message pointer-events-none" role="status">
        <Icon name="ph:circle-notch" class="animate-spin text-4xl" :aria-label="t('common.loading')" />
      </div>
      <div v-else-if="finished || paused" class="message pointer-events-none">
        <button type="button" class="go" :aria-label="t(finished ? 'media.replay' : 'media.play')" @click="toggle">
          <Icon :name="finished ? 'ph:arrow-counter-clockwise-bold' : 'ph:play-fill'" />
        </button>
      </div>

      <header class="top">
        <div class="min-w-0">
          <p class="name truncate" dir="auto">{{ title }}</p>
          <p v-if="notice" role="status" class="notice">{{ notice }}</p>
        </div>
        <button type="button" class="control" :aria-label="t('media.stop')" :title="t('media.stop')" @click="stop">
          <Icon name="ph:x-bold" />
        </button>
      </header>

      <div class="deck" dir="ltr">
        <div class="timeline" :style="{ '--at': percent(position), '--ready': percent(buffered), '--hover': hover ? percent(hover) : '0%' }"
          @pointermove="aim" @pointerleave="hover = 0">
          <output v-if="hover" class="num when">{{ mediaClock(hover) }}</output>
          <input type="range" min="0" :max="Math.floor(length)" step="1" :value="Math.floor(position)" :disabled="!length"
            :aria-label="t('media.seek')" :aria-valuetext="mediaClock(position)" @input="seek(Number(($event.target as HTMLInputElement).value))" />
        </div>
        <div class="row">
          <button type="button" class="control big" :aria-label="t(paused ? 'media.play' : 'media.pause')" @click="toggle">
            <Icon :name="paused ? 'ph:play-fill' : 'ph:pause-fill'" />
          </button>
          <button type="button" class="control jump" :aria-label="t('media.back')" :title="t('media.back')" @click="seek(position - 10)">
            <Icon name="ph:arrow-counter-clockwise" /><small>10</small>
          </button>
          <button type="button" class="control jump" :aria-label="t('media.forward')" :title="t('media.forward')" @click="seek(position + 10)">
            <Icon name="ph:arrow-clockwise" /><small>10</small>
          </button>
          <div class="volume">
            <button type="button" class="control" :aria-label="t(muted ? 'media.unmute' : 'media.mute')" @click="muted = !muted">
              <Icon :name="muted || !volume ? 'ph:speaker-x-fill' : volume < 0.5 ? 'ph:speaker-low-fill' : 'ph:speaker-high-fill'" />
            </button>
            <input v-model.number="volume" type="range" min="0" max="1" step="0.05" :aria-label="t('media.volume')"
              :style="{ '--at': (muted ? 0 : volume * 100) + '%' }" @input="muted = false" />
          </div>
          <p class="num time">{{ mediaClock(position) }}<span> / {{ mediaClock(length) }}</span></p>
          <span class="grow" />
          <MediaMenu v-if="session.subtitles.length" :label="t('media.subtitles')" icon="ph:subtitles" :items="subtitleItems" :value="sub"
            :lit="sub != null" :open="open === 'subtitles'" @toggle="openMenu('subtitles')" @pick="sub = $event; reload()" />
          <MediaMenu v-if="session.audio.length > 1" :label="t('media.audio')" icon="ph:waveform" :items="audioItems" :value="audio"
            :open="open === 'audio'" @toggle="openMenu('audio')" @pick="audio = $event ?? undefined; reload()" />
          <button v-if="canCast" type="button" class="control" :aria-label="t('media.cast')" :title="t('media.cast')" @click="cast">
            <Icon name="ph:screencast" />
          </button>
          <button v-if="canFloat && !sound" type="button" class="control float" :aria-label="t('media.floating')" :title="t('media.floating')" @click="float">
            <Icon name="ph:picture-in-picture" />
          </button>
          <button v-if="!sound" type="button" class="control" :aria-label="t(full ? 'media.exitFullscreen' : 'media.fullscreen')"
            :title="t(full ? 'media.exitFullscreen' : 'media.fullscreen')" @click="fullscreen">
            <Icon :name="full ? 'ph:corners-in' : 'ph:corners-out'" />
          </button>
        </div>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { readMediaCues } from '~/utils/mediaCues';
import { feedSource, feedType, feedVideo } from '~/utils/mediaFeed';
import { isAudioFile, mediaClock, mediaFileLabel, mediaTrackLabel } from '~/utils/mediaLabels';
import type { MediaTrack, PlayerMenu, Playback } from '~~/shared/utils/mediaPlayer';

const props = defineProps<{ hash: string; poster?: string; banner?: string }>();
const { t, locale } = useI18n();
const url = `/api/torrents/${props.hash}/media`;
const art = computed(() => props.banner || props.poster || '/intro.jpg');
const menu = ref<PlayerMenu>();
const session = ref<Playback>();
const index = ref(0);
const file = computed(() => menu.value?.files.find(f => f.index === index.value));
const title = computed(() => {
  const { episode, title } = mediaFileLabel(file.value?.name ?? '');
  return [episode, title].filter(Boolean).join(' ');
});
const sound = computed(() => Boolean(session.value && file.value && isAudioFile(file.value.name)));
const loading = ref(true);
const error = ref('');
const busy = ref(false);
const intro = ref(false);
const stage = ref<HTMLElement>();
const opening = ref<HTMLVideoElement>();
const video = ref<HTMLVideoElement>();
const src = ref('');
const controller = new AbortController();
let streamNumber = 0;
let feeding: AbortController | undefined;

// Tracks
const audio = ref<number>();
const sub = ref<number | null>(null);
const subtitle = computed(() => session.value?.subtitles.find(s => s.index === sub.value));
const items = (tracks: MediaTrack[]) => tracks.map((track, i) => {
  const { name, detail } = mediaTrackLabel(track, locale.value);
  return { value: track.index as number | null, name: name || t('media.track', { number: i + 1 }), detail };
});
const audioItems = computed(() => items(session.value?.audio ?? []));
const subtitleItems = computed(() => [{ value: null, name: t('media.off') }, ...items(session.value?.subtitles ?? [])]);
const open = ref<'audio' | 'subtitles' | ''>('');
function openMenu(name: 'audio' | 'subtitles') {
  open.value = open.value === name ? '' : name;
}

// Captions are drawn above the controls. The browser draws them only in the iPhone's own full screen.
const captions = ref<HTMLTrackElement>();
const caption = ref<HTMLElement>();
const captionUrl = ref('');
const captionError = ref(false);
function drawCaptions() {
  const cues = [...captions.value?.track.activeCues ?? []] as VTTCue[];
  caption.value?.replaceChildren(...cues.map(cue => {
    const line = document.createElement('p');
    line.append(cue.getCueAsHTML());
    return line;
  }));
}
function nativeCaptions(on: boolean) {
  if (captions.value) captions.value.track.mode = on ? 'showing' : 'hidden';
}
watch(captionUrl, async (url, _, cleanup) => {
  caption.value?.replaceChildren();
  const track = captions.value?.track;
  if (!url || !track) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  track.mode = 'hidden';
  track.addEventListener('cuechange', drawCaptions, { signal: controller.signal });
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

// Playback position. A converted stream starts at `offset` and cannot seek past what was received.
const converted = ref(false);
const offset = ref(0);
const position = ref(0);
const buffered = ref(0);
const hover = ref(0);
const nativeLength = ref(0);
const length = computed(() => session.value?.duration || nativeLength.value);
const paused = ref(false);
const finished = ref(false);
const waiting = ref(false);
const percent = (value: number) => length.value ? Math.min(100, value / length.value * 100) + '%' : '0%';
let seeking: ReturnType<typeof setTimeout> | undefined;

function inBuffer(time: number) {
  const ranges = video.value?.buffered;
  for (let i = 0; i < (ranges?.length ?? 0); i++) if (time >= ranges!.start(i) && time < ranges!.end(i)) return true;
  return false;
}

function seek(target: number) {
  if (!video.value || !length.value) return;
  const to = Math.min(Math.max(0, target), Math.max(0, length.value - 1));
  position.value = to;
  finished.value = false;
  wake();
  clearTimeout(seeking);
  seeking = undefined;
  if (!converted.value) video.value.currentTime = to;
  else if (inBuffer(to - offset.value)) video.value.currentTime = to - offset.value;
  // Each jump restarts the converter: wait for the last one of a series.
  else seeking = setTimeout(() => { seeking = undefined; reload(to, true); }, 350);
}

function updateTime() {
  const el = video.value;
  if (!el?.readyState) return;
  if (!seeking) position.value = offset.value + el.currentTime;
  const ranges = el.buffered;
  for (let i = 0; i < ranges.length; i++) {
    if (ranges.start(i) <= el.currentTime + 0.5 && ranges.end(i) >= el.currentTime) buffered.value = offset.value + ranges.end(i);
  }
}

function aim(event: PointerEvent) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  hover.value = event.pointerType === 'touch' ? 0
    : Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * length.value;
}

function toggle() {
  const el = video.value;
  if (!el) return;
  if (finished.value) {
    finished.value = false;
    if (converted.value && offset.value) reload(0, true);
    else { el.currentTime = 0; el.play().catch(() => {}); }
  } else if (el.paused) el.play().catch(() => {});
  else el.pause();
  wake();
}

function playing() {
  waiting.value = false;
  paused.value = false;
  finished.value = false;
  wake();
}

// Controls fade while the film plays
const awake = ref(true);
const shown = computed(() => awake.value || paused.value || finished.value || Boolean(open.value) || sound.value || !session.value);
let sleep: ReturnType<typeof setTimeout> | undefined;
function wake() {
  awake.value = true;
  clearTimeout(sleep);
  sleep = setTimeout(() => { awake.value = false; }, 2800);
}
function tap(event: MouseEvent) {
  if (open.value) open.value = '';
  else if ((event as PointerEvent).pointerType !== 'touch') toggle();
  else if (awake.value) awake.value = false;
  else wake();
}

const volume = ref(1);
const muted = ref(false);
watch([volume, muted, video], () => {
  if (!video.value) return;
  video.value.volume = volume.value;
  video.value.muted = muted.value;
  try { localStorage.setItem('trackarr.volume', String(volume.value)); } catch { /* Storage may be blocked. */ }
}, { flush: 'post' });

const full = ref(false);
function fullscreen() {
  if (sound.value) return;
  const el = video.value as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | undefined;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else if (stage.value?.requestFullscreen) stage.value.requestFullscreen().catch(() => {});
  else el?.webkitEnterFullscreen?.();
}
const onFullscreen = () => { full.value = document.fullscreenElement === stage.value; };

const canFloat = ref(false);
function float() {
  if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
  else video.value?.requestPictureInPicture().catch(() => {});
}

const canCast = ref(false);
const castError = ref(false);
const notice = computed(() => castError.value ? t('media.castError') : captionError.value ? t('media.captionError') : '');
async function cast() {
  castError.value = false;
  try {
    await video.value!.remote.prompt();
  } catch (e) {
    castError.value = (e as Error).name !== 'NotAllowedError';
  }
}

// Only while the player has focus, so the page keeps its own shortcuts
function shortcut(event: KeyboardEvent) {
  if (!session.value || intro.value || busy.value || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as HTMLElement;
  const slider = target instanceof HTMLInputElement;
  const actions: Record<string, () => void> = {
    k: toggle, f: fullscreen, m: () => { muted.value = !muted.value; },
    j: () => seek(position.value - 10), l: () => seek(position.value + 10),
  };
  if (!(target instanceof HTMLButtonElement)) actions[' '] = toggle;
  if (!slider) {
    actions.arrowleft = () => seek(position.value - 5);
    actions.arrowright = () => seek(position.value + 5);
    actions.arrowup = () => { volume.value = Math.min(1, volume.value + 0.1); muted.value = false; };
    actions.arrowdown = () => { volume.value = Math.max(0, volume.value - 0.1); };
  }
  const action = actions[event.key.toLowerCase()];
  if (!action) return wake();
  event.preventDefault();
  action();
  wake();
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    menu.value = await $fetch<PlayerMenu>(url, { signal: controller.signal, retry: 0 });
    const { files } = menu.value;
    // A season starts at its first episode, a film at its largest file
    const episodes = files.filter(f => mediaFileLabel(f.name).episode).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    index.value = (episodes.length > 1 ? episodes[0] : files.reduce<typeof files[number] | undefined>(
      (largest, f) => !largest || f.size > largest.size ? f : largest, undefined))?.index ?? 0;
    if (episodes.length > 1) menu.value.files = [...episodes, ...files.filter(f => !episodes.includes(f))];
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
    if (!intro.value && session.value) begin();
  }
}

function begin() {
  paused.value = finished.value = false;
  buffered.value = nativeLength.value = 0;
  reload(0);
  // The keyboard drives the player right away
  nextTick(() => stage.value?.querySelector<HTMLElement>('.control.big')?.focus({ preventScroll: true }));
}

function skip() {
  if (!intro.value) return;
  opening.value?.pause();
  intro.value = false;
  if (session.value) begin();
}

function reload(at = position.value, force = false) {
  const current = session.value!;
  clearTimeout(seeking);
  seeking = undefined;
  waiting.value = true;
  finished.value = false;
  converted.value = force || !current.direct || (sub.value != null && sub.value >= 0);
  offset.value = converted.value ? Math.floor(at) : 0;
  position.value = at;
  buffered.value = at;
  captionError.value = false;
  const params = new URLSearchParams({ key: String(++streamNumber), start: String(offset.value) });
  if (audio.value != null) params.set('audio', String(audio.value));
  if (sub.value != null) params.set('sub', String(sub.value));
  const base = `/api/media/${current.id}?${params}&mode=`;
  captionUrl.value = subtitle.value && !subtitle.value.bitmap ? base + 'captions' : '';
  feeding?.abort();
  feeding = undefined;
  const Source = converted.value ? feedSource() : undefined;
  if (!Source && video.value) video.value.disableRemotePlayback = false;
  src.value = Source ? '' : base + (converted.value ? 'convert' : 'original');
  nextTick(() => {
    if (Source && video.value) {
      feeding = new AbortController();
      const type = feedType(!sound.value, current.audio.length > 0);
      src.value = feedVideo(new Source(), video.value, base + 'convert', type, feeding.signal, failed);
      return nextTick(play);
    }
    play();
  });
}

function play() {
  video.value?.play().catch(e => {
    // A new stream replaced this one before it could start
    if ((e as Error).name === 'AbortError') return;
    paused.value = true;
    waiting.value = false;
  });
}

function ready() {
  const el = video.value!;
  if (!converted.value) {
    if (position.value) el.currentTime = position.value;
    if (Number.isFinite(el.duration)) nativeLength.value = el.duration;
  }
  canCast.value = !!el.remote?.prompt && !el.disableRemotePlayback;
  canFloat.value = document.pictureInPictureEnabled === true;
}

function failed() {
  if (!session.value) return;
  if (!converted.value) return reload(position.value, true);
  stop();
  error.value = t('media.failed');
}

function stop() {
  const id = session.value?.id;
  clearTimeout(seeking);
  seeking = undefined;
  if (full.value) document.exitFullscreen().catch(() => {});
  session.value = undefined;
  opening.value?.pause();
  video.value?.pause();
  feeding?.abort();
  feeding = undefined;
  src.value = '';
  captionUrl.value = '';
  open.value = '';
  castError.value = false;
  if (id) $fetch(`/api/media/${id}`, { method: 'DELETE' }).catch(() => {});
}

onMounted(() => {
  document.addEventListener('fullscreenchange', onFullscreen);
  try {
    const saved = Number(localStorage.getItem('trackarr.volume') ?? 1);
    if (saved >= 0 && saved <= 1) volume.value = saved;
  } catch { /* Storage may be blocked. */ }
  stage.value?.scrollIntoView({ block: 'nearest' });
  load();
});
onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', onFullscreen);
  clearTimeout(sleep);
  controller.abort();
  stop();
});
</script>

<style scoped>
/* Always a dark room, whatever the theme of the site */
.stage { --glow:var(--tint,#93e8d1); container-type:inline-size; position:relative; isolation:isolate; overflow:hidden; width:100%; aspect-ratio:16/9; max-height:calc(100dvh - 110px); min-height:240px; border-radius:var(--room-radius,12px); background:#050608; color:#fff; color-scheme:dark; box-shadow:0 24px 70px -30px #000c; scroll-margin-top:72px }
:global([data-design="editorial"] .stage) { --glow:#f5f4f0 }
.stage:fullscreen { max-height:none; border-radius:0 }
.quiet { cursor:none }
.screen { position:absolute; inset:0; width:100%; height:100%; object-fit:contain }
.backdrop { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:-1; transition:opacity .5s,filter .5s; mask-image:linear-gradient(#000 30%,#0006) }
.resting::after { content:''; position:absolute; inset:0; z-index:-1; background:linear-gradient(0deg,#050608f2,#05060873 48%,transparent 75%) }
.dim { opacity:.32; filter:blur(5px); scale:1.03 }
.message { isolation:isolate; position:absolute; inset:0; display:grid; place-content:center; justify-items:center; gap:14px; padding:24px; text-align:center; font-size:15px }
.message > * { pointer-events:auto }
.pointer-events-none { pointer-events:none }

/* Waiting for the seeders: the lighthouse looks for them */
.beam { position:absolute; inset:-60%; z-index:-1; pointer-events:none; background:conic-gradient(from -14deg at 50% 50%,transparent,color-mix(in srgb,var(--glow) 80%,transparent) 14deg,transparent 28deg,transparent 180deg,color-mix(in srgb,var(--glow) 45%,transparent) 194deg,transparent 208deg); mask-image:radial-gradient(#000,transparent 66%); filter:blur(3px); animation:sweep 5s linear infinite }
.connecting { font-family:var(--display,inherit); font-size:clamp(18px,2.4cqw,28px); font-weight:600; text-shadow:0 2px 20px #000 }
@keyframes sweep { to { rotate:360deg } }
@media(prefers-reduced-motion:reduce) { .beam { animation:none } }

.again { display:inline-flex; align-items:center; gap:8px; min-height:44px; padding:0 18px; border-radius:var(--control-radius,8px); background:#0b0d11d9; border:1px solid #ffffff33; font-size:14px; font-weight:500 }
.again:hover { background:#24272e }
.skip { position:absolute; inset-block-end:24px; inset-inline-end:24px }
.go { display:grid; place-items:center; width:84px; aspect-ratio:1; border-radius:50%; font-size:34px; background:var(--glow); color:#14161b; box-shadow:0 10px 50px #0009 }
.go:hover { filter:brightness(1.08) }

.top,.deck { position:absolute; inset-inline:0; padding-inline:clamp(12px,2cqw,26px); transition:opacity .25s }
.top { top:0; display:flex; align-items:start; justify-content:space-between; gap:16px; padding-block:clamp(10px,1.6cqw,20px) 48px; background:linear-gradient(#050608d9,transparent) }
.name { padding-top:9px; font-size:15px; font-weight:500 }
.notice { margin-top:4px; font-size:13px; color:#ffcf87 }
.deck { bottom:0; padding-block:64px clamp(8px,1.2cqw,16px); background:linear-gradient(transparent,#050608e6 62%) }
/* The shade lets clicks reach the picture */
.top,.deck { pointer-events:none }
.top button,.timeline,.row { pointer-events:auto }
.quiet :is(.top,.deck) { opacity:0 }
.quiet :is(.top button,.timeline,.row) { pointer-events:none }
.row { display:flex; align-items:center; gap:4px }
.stage :deep(.control) { flex:none; display:grid; place-items:center; position:relative; min-width:44px; height:44px; border-radius:10px; font-size:22px; color:#fff }
.stage :deep(.control:hover) { background:#ffffff1f }
.stage :deep(.control.lit) { color:var(--glow) }
.stage :deep(.big) { font-size:27px }
.stage :deep(.jump) { font-size:30px }
.jump small { position:absolute; inset:0; display:grid; place-items:center; padding-top:2px; font-size:9px; line-height:1; font-weight:700 }
.time { margin-inline-start:8px; font-size:14px; white-space:nowrap }
.time span { color:#ffffffa6 }
.stage :deep(:is(.control,.go,.again):focus-visible),.stage input:focus-visible { outline:2px solid var(--glow); outline-offset:2px }

/* The part already played is lit. The handle is the lantern. */
input[type=range] { appearance:none; display:block; width:100%; margin:0; background:none; cursor:pointer; border-radius:6px }
input[type=range]::-webkit-slider-thumb { appearance:none; width:14px; height:14px; border-radius:50%; background:#fff; box-shadow:0 0 0 4px color-mix(in srgb,var(--glow) 40%,transparent),0 0 22px 5px var(--glow) }
input[type=range]::-moz-range-thumb { width:14px; height:14px; border:0; border-radius:50%; background:#fff; box-shadow:0 0 0 4px color-mix(in srgb,var(--glow) 40%,transparent),0 0 22px 5px var(--glow) }
.timeline { position:relative; height:28px }
.timeline::before { content:''; position:absolute; inset-inline:0; top:12px; height:4px; border-radius:4px; transition:height .15s,top .15s;
  background:linear-gradient(var(--glow) 0 0) 0/var(--at) 100% no-repeat,linear-gradient(#fff8 0 0) 0/var(--ready) 100% no-repeat,linear-gradient(#ffffff30 0 0) 0/var(--hover) 100% no-repeat,#ffffff2e }
.timeline:hover::before { top:11px; height:6px }
.timeline input { position:relative; height:28px }
.when { position:absolute; bottom:30px; left:clamp(28px,var(--hover),calc(100% - 28px)); translate:-50%; padding:4px 9px; border-radius:7px; background:#15171cf5; font-size:13px; pointer-events:none }
.volume { display:flex; align-items:center }
.volume input { width:78px; height:20px; background:linear-gradient(#fff 0 0) 0 50%/var(--at) 4px no-repeat,linear-gradient(#ffffff3d 0 0) 0 50%/100% 4px no-repeat }
.volume input::-webkit-slider-thumb { width:12px; height:12px; box-shadow:none }
.volume input::-moz-range-thumb { width:12px; height:12px; box-shadow:none }

.caption { position:absolute; inset-inline:6%; bottom:clamp(100px,11cqw,124px); pointer-events:none; text-align:center; font-size:clamp(16px,2.5cqw,38px); line-height:1.35; font-weight:500; white-space:pre-line; text-shadow:0 0 4px #000,0 2px 6px #000,0 0 14px #000a; transition:bottom .25s }
.quiet .caption { bottom:5% }

.sound { aspect-ratio:auto; height:clamp(320px,38cqw,440px) }
.cover { position:absolute; inset-inline:0; margin-inline:auto; top:12%; height:46%; border-radius:12px; box-shadow:0 20px 60px #000b }
.sound .screen { opacity:0 }
.sound .message { inset-block:0 25% }

@container (max-width:760px) { .volume input,.stage .float.control { display:none } }
@container (max-width:560px) {
  .jump,.volume { display:none !important }
  .row { gap:0 }
  .stage :deep(.control) { min-width:42px }
  .time { font-size:13px; margin-inline-start:4px }
  .caption { bottom:88px }
  .cover { top:64px; height:42% }
  .go { width:64px; font-size:27px }
}
@media(max-width:800px) { .resting { aspect-ratio:auto } }
@media(prefers-reduced-motion:reduce) { .stage * { transition:none !important } }
</style>
