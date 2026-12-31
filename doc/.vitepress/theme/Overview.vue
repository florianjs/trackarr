<script setup lang="ts">
import { withBase } from 'vitepress'
import { onMounted, ref } from 'vue'

const journeys = [
  { title: 'Getting started', art: 'ship', path: 'getting-started', description: 'Choose a server, install Trackarr and bring your tracker online.' },
  { title: 'Administration', art: 'tower', path: 'admin', description: 'Manage your community, set permissions and keep your tracker healthy.' },
  { title: 'Member guide', art: 'port', path: 'members', description: 'Find torrents, start seeding and understand how your ratio works.' },
]
const topics = [
  { title: 'Warrant canary', path: 'warrant-canary', art: 'canary', description: 'Publish a statement and know when to renew it.' },
  { title: 'Federation', path: 'federation', art: 'federation', description: 'Share selected listings with another tracker.' },
]
const video = ref<HTMLVideoElement>()
const playing = ref(false)
const failed = ref(false)
const shortcut = ref('Ctrl K')

function search() {
  document.querySelector<HTMLButtonElement>('.VPNavBarSearch .DocSearch-Button')?.click()
}

function toggle() {
  if (video.value?.paused) video.value.play().catch(() => { playing.value = false })
  else video.value?.pause()
}

onMounted(() => {
  if (/Mac|iPhone|iPad/.test(navigator.platform)) shortcut.value = '⌘ K'
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) toggle()
})
</script>

<template>
  <main>
    <section class="sea">
      <video ref="video" muted loop playsinline preload="none" aria-hidden="true"
        :poster="withBase('/art/kraken.webp')" :src="withBase('/art/kraken.mp4')"
        @playing="playing = true" @pause="playing = false" @error="failed = true"></video>
      <div class="wrap intro">
        <h1>Trackarr Docs</h1>
        <p>Everything you need to set up, run and use a private BitTorrent tracker.</p>
        <button class="find" type="button" @click="search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/></svg>
          Search documentation
          <kbd>{{ shortcut }}</kbd>
        </button>
        <div class="shortcuts">
          <span>Popular</span>
          <a :href="withBase('/guide/getting-started.html')">Installation</a>
          <a :href="withBase('/guide/warrant-canary.html')">Warrant canary</a>
          <a :href="withBase('/guide/federation.html')">Federation</a>
        </div>
      </div>
      <button v-if="!failed" class="play" type="button" @click="toggle"
        :aria-label="playing ? 'Pause animation' : 'Play animation'">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path v-if="playing" d="M8 5v14m8-14v14" stroke-width="3.5"/>
          <path v-else d="M7 4v16l12-8z" fill="currentColor"/>
        </svg>
      </button>
    </section>
    <div class="wrap library">
      <div class="heading">
        <h2>Start here</h2>
        <a :href="withBase('/guides.html')">All guides <span aria-hidden="true">→</span></a>
      </div>
      <div class="journeys">
        <a v-for="item in journeys" :key="item.path" class="journey" :href="withBase('/guide/' + item.path + '.html')">
          <img :src="withBase('/art/' + item.art + '.webp')" alt="" width="960" height="370">
          <div>
            <h3>{{ item.title }}
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
            </h3>
            <p>{{ item.description }}</p>
          </div>
        </a>
      </div>
      <h2>Featured guides</h2>
      <div class="topics">
        <a v-for="topic in topics" :key="topic.path" :href="withBase('/guide/' + topic.path + '.html')">
          <img loading="lazy" :src="withBase('/art/' + topic.art + '.webp')" :class="topic.art" alt="">
          <div><h3>{{ topic.title }}</h3><p>{{ topic.description }}</p></div>
        </a>
      </div>
      <div class="more">
        <a :href="withBase('/guide/troubleshooting.html')">Troubleshooting</a>
        <a :href="withBase('/integrations/torznab.html')">Torznab integration</a>
        <a href="https://trackarr.florianargaud.com/">Live demo ↗</a>
        <a :href="withBase('/support/trackarr.html')">Support Trackarr</a>
        <a :href="withBase('/support/professional.html')">Professional support</a>
      </div>
    </div>
  </main>
</template>

<style scoped>
.wrap { width: min(86%, 1160px); margin-inline: auto; }
svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.sea {
  isolation: isolate;
  position: relative;
  background: #080808;
  color: #fafafa;
  overflow: hidden;
  border-bottom: 1px solid #272727;
}
video {
  position: absolute;
  z-index: -1;
  height: 100%;
  width: 58%;
  right: max(0px, (100% - 1640px)/2);
  object-fit: cover;
  object-position: 50% 30%;
  mask-image: linear-gradient(90deg, transparent, black 24%, black 100%);
}
.intro { padding-block: clamp(72px, 6.7vw, 112px); }
h1, h2, h3 { font-family: var(--display); font-weight: 700; }
h1 { font-size: clamp(58px, 6.1vw, 94px); line-height: 1.05; letter-spacing: -.066em; }
.intro p { margin: 18px 0 30px; width: min(44%, 440px); font-size: clamp(18px, 1.45vw, 21px); color: #c5c5c5; line-height: 1.55; }
.find {
  width: min(48%, 510px);
  display: flex;
  align-items: center;
  gap: 13px;
  padding: 0 15px 0 19px;
  height: 58px;
  background: #171717;
  color: #d0d0d0;
  border: 1px solid #484848;
  border-radius: 12px;
  text-align: left;
  box-shadow: 0 8px 26px #0002;
}
.find svg { color: #77dfcb; }
.find:hover, .play:hover { border-color: #77dfcb; }
kbd { font: 500 13px var(--vp-font-family-base); color: #d0d0d0; margin-left: auto; border: 1px solid #444444; background: #242424; border-radius: 6px; padding: 3px 7px; }
.shortcuts { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px 18px; font-size: 13px; margin-top: 16px; }
.shortcuts span { color: #a0a0a0; }
.shortcuts a { color: #e0e0e0; font-weight: 500; }
.play {
  position: absolute;
  bottom: 20px;
  right: 3%;
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: 1px solid #ffffff63;
  background: #090909bd;
}
.play svg { width: 16px; }
.library { padding: 44px 0 56px; }
.heading, h3 { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.heading a, .more a { font-size: 14px; font-weight: 550; color: var(--vp-c-brand-1); }
.heading span { margin-left: 5px; font-size: 18px; }
h2 { font-size: 32px; line-height: 1.25; letter-spacing: -.045em; }
h3 { font-size: 23px; line-height: 1.35; letter-spacing: -.035em; }
h3 svg { color: var(--vp-c-brand-1); }
.library p { margin-top: 7px; line-height: 1.6; font-size: 15px; color: var(--vp-c-text-2); }
.journeys, .topics { display: grid; gap: 22px; margin: 22px 0 50px; grid-template-columns: repeat(3, 1fr); }
.journey { border-radius: 16px; background: var(--vp-c-bg-soft); overflow: hidden; border: 1px solid var(--vp-c-divider); }
.journey:hover { border-color: var(--vp-c-brand-1); }
.journey img { width: 100%; aspect-ratio: 2.6; object-fit: cover; }
.journey div { padding: 20px 22px 24px; }
.topics { grid-template-columns: 1fr 1fr; }
.topics a { display: flex; gap: 20px; align-items: center; }
.topics img { width: 34%; aspect-ratio: 1.55; object-fit: cover; border-radius: 10px; }
.canary { object-position: left; }
.topics h3 { font-size: 21px; }
.topics a:hover h3 { color: var(--vp-c-brand-1); }
.more { display: flex; flex-wrap: wrap; gap: 16px 32px; border-top: 1px solid var(--vp-c-divider); padding-top: 32px; }
.more a:hover, .heading a:hover, .shortcuts a:hover { text-decoration: underline; text-underline-offset: 4px; }
@media (min-width: 1101px) and (max-width: 1320px) {
  .find { width: 44%; }
  .intro p { width: 42%; }
}
@media (min-width: 1500px) {
  h1 { font-size: 86px; }
  video { width: 54%; }
}
@media (min-width: 1640px) {
  video { width: 940px; right: calc(50% - 860px); mask-image: linear-gradient(90deg,transparent,black 19%,black 85%,transparent); }
}
@media (max-width: 1100px) {
  .wrap { width: 91%; }
  .journeys { gap: 14px; }
  .journey div { padding: 16px; }
  video {
    top: 50%;
    transform: translateY(-50%);
    height: auto;
    aspect-ratio: 7/4;
    mask-image: linear-gradient(transparent,black 13%,black 84%,transparent), linear-gradient(90deg,transparent,black 21%);
    mask-composite: intersect;
  }
  .intro { padding-block: 50px; }
  .intro p { width: 45%; }
  .shortcuts { gap: 10px; }
}
@media (max-width: 820px) {
  .wrap { width: 89%; }
  .sea { display: flex; flex-direction: column; }
  video { position: relative; top: auto; transform: none; width: 100%; height: auto; max-height: 365px; object-fit: cover; object-position: center 26%; mask-image: linear-gradient(black 74%,transparent); }
  .intro { padding: 0 0 32px; margin-top: -22px; text-align: center; }
  .intro p { width: min(100%, 400px); margin: 12px auto 22px; font-size: 17px; }
  .find { width: 100%; max-width: 510px; margin: 0 auto; height: 52px; font-size: 15px; }
  .play { top: 14px; right: 14px; }
  .shortcuts { justify-content: center; gap: 14px; }
  .shortcuts span, kbd { display: none; }
  .journeys, .topics { grid-template-columns: 1fr; margin: 18px 0 36px; }
  .journey div { padding: 17px 20px 20px; }
  .library { padding: 30px 0; }
  h1 { font-size: clamp(39px, 11vw, 62px); }
  h2 { font-size: 27px; }
  h3 { font-size: 22px; }
  .topics { gap: 24px; }
  .topics a { gap: 14px; }
  .topics img { aspect-ratio: 1.15; }
  .topics p { font-size: 14px; margin-top: 4px; }
  .more { display: grid; gap: 14px; }
}
@media (min-width: 660px) and (max-width: 820px) {
  .journey { display: grid; grid-template-columns: 39% auto; }
  .journey img { height: 100%; }
}
@media (max-width: 360px) {
  .shortcuts { gap: 10px; font-size: 12px; }
}
</style>
