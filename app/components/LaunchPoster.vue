<template>
  <section class="poster" :class="launch.design">
    <svg v-if="launch.design === 'beacon'" aria-hidden="true" viewBox="0 0 1000 800" preserveAspectRatio="xMidYMax slice">
      <circle v-for="i in 74" :key="i" :cx="(i * 149) % 1000" :cy="(i * i * 31) % 615" :r="i % 3 * .55 + .5" fill="#bffbff" opacity=".58"/>
      <circle cx="813" cy="362" r="95" fill="#f3d9a7"/>
      <path d="M0 640 116 578 190 621 350 537 558 610 699 518 747 543 900 441 1000 503V800H0Z" fill="#286679"/>
      <path d="M0 690 140 640 173 641 270 602 328 605 455 648 790 629 936 510 1000 543V800H0Z" fill="#184453"/>
      <path d="M0 646H1000V800H0Z" fill="#0b3145"/>
      <path v-for="i in 85" :key="'sea'+i" :d="'M'+(i*179%1000)+' '+(649+i*i%151)+'h'+(i*59%85)" stroke="#7abbbc" :opacity=".1+(i%5)/12" stroke-linecap="round"/>
      <path d="M0 721 62 680 123 660 154 621 223 601 270 630 301 641 326 694 385 716Z" fill="#081f31"/>
      <path d="m200 465 -15 157h47l-14-157Z" fill="#f8e6c6"/>
      <path d="m210 465 4 157h18l-14-157Z" fill="#82a8b1"/>
      <path d="M193 451H225V474H193Z M185 451 209 432 233 451Z M186 477H232V484H186Z" fill="#071c2a"/>
      <path d="M198 454H220V470H198Z" fill="#ffe6a5"/>
      <path d="M218 457 1000 294V464L218 466Z" fill="#ffefae" opacity=".16"/>
      <path d="M205 507h6v15h-6zM205 554h6v15h-6z" fill="#153d51"/>
    </svg>
    <svg v-else-if="launch.design === 'atlas'" aria-hidden="true" viewBox="0 0 1000 800" preserveAspectRatio="xMidYMid slice">
      <g fill="none" stroke="#246258" opacity=".38">
        <path v-for="i in 25" :key="i" :transform="'translate('+(-i*7)+' '+(-i*7)+')'" d="M-50 677Q192 657 202 475T320 220Q433 200 420 55T650-90"/>
        <circle v-for="i in 12" :key="'map'+i" cx="918" cy="665" :r="32+i*21"/>
        <path d="M-50 800 1000 570M918 0V800M0 665H1000M1000 800 705 303"/>
      </g>
      <path d="M918 560 932 651 998 665 932 679 918 770 904 679 838 665 904 651Z" fill="#c45131"/>
      <path d="M918 560V770L904 679 838 665 904 651Z" fill="#163e39"/>
    </svg>
    <div v-else class="orbit" aria-hidden="true"></div>
    <div class="copy">
      <p class="brand">{{ site }}</p>
      <h1>{{ launch.title }}</h1>
      <PluginClock :key="launch.endsAt" :ends-at="launch.endsAt" @expired="$emit('expired')" />
      <div class="actions"><slot /></div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { Launch } from '~~/shared/utils/sitePlugins';
defineProps<{ launch: Launch; site: string }>();
defineEmits<{ expired: [] }>();
</script>

<style scoped>
.poster { position:relative; isolation:isolate; display:grid; align-items:center; overflow:hidden; container-type:inline-size; font-family:'IBM Plex Sans',sans-serif; color:#f3f6ff; --cta:#ffd688; --on-cta:#0b2736 }
svg,.orbit { position:absolute; inset:0; width:100%; height:100%; z-index:-1; pointer-events:none }
.beacon { background:linear-gradient(#071c32,#165169 62%,#fab074) }
.beacon .copy { background:linear-gradient(#05182999,#051829e6); border:1px solid #d5faff30; border-radius:20px; backdrop-filter:blur(8px) }
.copy { width:min(94%,570px); margin:6% auto; padding:clamp(16px,5cqi,46px); text-align:center; overflow-wrap:anywhere }
.brand { font-size:1.1rem; font-weight:600; letter-spacing:.05em; margin-bottom:1.7rem }
h1 { font:700 clamp(28px,6cqi,58px)/1.04 'Space Grotesk',sans-serif; letter-spacing:-.045em; text-wrap:balance; margin-bottom:2rem }
.atlas { background:#f6eedb; color:#153e39; --cta:#153e39; --on-cta:#fff9eb; --clock-font:'Source Serif 4',serif }
.atlas .copy { background:#f6eedbea; border-block:3px double #153e3980 }
.atlas h1 { font-family:'Source Serif 4',serif; font-weight:400; font-style:italic }
.atlas .brand { color:#983420 }
.eclipse { background:radial-gradient(ellipse at 50% 0%,#4c244d,transparent 58%),#120f20; --cta:#e2c6ff; --on-cta:#21122a; --clock-font:'IBM Plex Mono',monospace }
.orbit { inset:12% auto auto 50%; transform:translateX(-50%); width:160%; height:auto; aspect-ratio:1; border-radius:50%; background:#100e1e; box-shadow:0 -1px 3px #fff,0 -6px 19px #ff8a64,0 -25px 100px #a94390,inset 0 24px 70px #462548 }
@container (max-width:620px) {
  .beacon svg { height:42%; top:auto }
  .beacon .copy { margin-bottom:210px }
  .atlas svg { opacity:.65 }
}
.eclipse .brand { color:#ffb99b }
.actions { margin-top:1.7rem; display:grid; justify-items:center; gap:1rem }
.actions :deep(.reserve) { display:inline-block; background:var(--cta); color:var(--on-cta); padding:.85rem 1.65rem; border-radius:30px; font-weight:600 }
.atlas .actions :deep(.reserve) { border-radius:2px }
.actions :deep(.enter) { color:inherit; font-size:.925rem; text-decoration:underline; text-underline-offset:4px }
</style>
