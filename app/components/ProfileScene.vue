<template>
  <div aria-hidden="true" class="scene" :class="[scene,{mini}]">
    <div class="sky" />
    <div class="focus">
      <svg v-if="scene==='tempest'" viewBox="0 0 100 100" fill="none" stroke="white" stroke-width="1.6">
        <path d="M56-10 42 17 53 13 32 43 48 39 29 82 66 29 48 34 71-8"/>
        <path stroke-width=".7" d="M56 42 61 54 73 59 83 80M43 32 29 27 16 31"/>
      </svg>
      <svg v-else-if="scene==='runes'" viewBox="0 0 100 100" stroke="currentColor" fill="none">
        <circle cx="50" cy="50" r="48"/><circle cx="50" cy="50" r="39"/>
        <circle cx="50" cy="50" r="44" stroke-width="4" stroke-dasharray="1 3 2 4"/>
        <path d="M50 11 84 70H16ZM50 89 16 30H84ZM50 31 63 50 50 69 37 50Z"/>
      </svg>
      <svg v-else-if="scene==='sakura'" viewBox="0 0 100 100">
        <path fill="#431d47" d="M108 0Q82 33 51 24L26 12L45 25L0 32Q53 28 62 32L39 49L70 34L110 14Z"/>
        <g v-for="i in 12" :key="i" :transform="'translate('+(i*8)+' '+(31-i*1.1+8*Math.sin(i))+') scale('+(0.5+(i%3)*.26)+')'">
          <ellipse v-for="j in 5" :key="j" cx="0" cy="-6" rx="4" ry="6" :transform="'rotate('+j*72+')'" :fill="i%2?'#ffbad4':'#fff1f4'"/>
          <circle r="2" fill="#ff758d"/>
        </g>
      </svg>
    </div>
    <div class="ground" />
    <i v-for="n in (mini?9:30)" :key="n" :style="particle(n)">{{ scene==='digital' ? (n%2?'10101':'01001') : '' }}</i>
  </div>
</template>
<script setup lang="ts">
import type { ProfileScene } from '~~/shared/utils/profileScenes';
const props = defineProps<{scene:ProfileScene; mini?:boolean}>();
// Negative delays spread particles across their trajectory even on first paint.
function particle(n:number) {
  return {
    left: (props.mini ? n*37%100 : 30+n*43%72)+'%',
    top: (n*67%103)+'%',
    '--size': (1+n%3)+'px',
    '--rate': (0.73+n%7*.094),
    animationDelay: -(n*2.39)+'s',
  };
}
</script>
<style scoped>
.scene { position:absolute; inset:0; overflow:hidden; pointer-events:none; container-type:size;
  --x:70%; --c:#aaaaff; --sky:#101229; --loop:6s;
  color:var(--c); background:radial-gradient(ellipse 42% 115% at var(--x) 105%,color-mix(in srgb,currentColor 48%,transparent),transparent),var(--sky) }
.mini { --x:50% }
.sky,.ground,.focus,.focus::after,.sky::before,.ground::after,i { position:absolute }
.sky,.ground,.sky::before,.ground::after { inset:0 }
.sky { background:radial-gradient(#fff9 .6px,transparent 1.1px) 0 0/61px 53px,radial-gradient(#fffe .5px,transparent 1px) 7px 25px/97px 63px }
.focus { width:min(80cqh,65cqw); aspect-ratio:1; top:50%; left:var(--x); translate:-50% -50% }
i { width:var(--size); height:var(--size); border-radius:50%; box-shadow:0 0 5px currentColor; background:currentColor;
  animation:rise calc(var(--loop) * var(--rate)) linear infinite }
.embers { --c:#ff792f; --sky:#240e1a; --loop:4s }
.embers .focus { width:min(49cqh,37cqw); border-radius:50%; background:linear-gradient(#1b0813 35%,#942820); border:2px solid #ffd199; box-shadow:0 0 5px 3px #ffd794,0 0 25px 7px #ff5000,0 0 84px 30px #fc20028c; animation:breathe 3s ease-in-out infinite alternate }
.embers i { height:calc(2 * var(--size)); background:#ffdf72; box-shadow:0 0 4px 1px #ff6200 }
:is(.embers,.aurora,.snow,.tempest) .ground { top:48%; background:#170d1bad; clip-path:polygon(0 100%,0 0,28% 87%,46% 41%,50% 65%,60% 22%,70% 76%,79% 33%,83% 52%,90% 15%,100% 58%,100% 100%) }
:is(.embers,.aurora,.snow,.tempest) .ground::after { content:''; background:#0f1123; clip-path:polygon(0 100%,0 30%,34% 50%,52% 83%,59% 54%,68% 89%,76% 74%,80% 47%,87% 68%,95% 22%,100% 36%,100% 100%) }
.aurora { --c:#52ffd7; --sky:#062540; --path:twinkle }
.aurora .sky::before { content:''; inset:-45% -15% 30%; transform-origin:75% 30%; background:repeating-linear-gradient(85deg,#fff1,transparent 2%,#fff1 3%),linear-gradient(110deg,#5b4af1,#37ffb5 58%,#84e6ff 66%,#956af7 84%); mask:radial-gradient(ellipse 49% 66% at 57% 0,transparent 22%,#0004 54%,black 91%,transparent 100%); animation:curtain 7s ease-in-out infinite alternate }
.sakura { --c:#ffb5d4; --sky:#582451; --loop:8s }
.sakura .focus { width:min(125cqh,94cqw); animation:sway 5s ease-in-out infinite alternate; transform-origin:right top }
.sakura i { width:calc(3 * var(--size)); height:calc(4 * var(--size)); border-radius:80% 0; background:#ffddec }
.orbit { --c:#be84ff; --path:twinkle }
.orbit .focus { width:min(62cqh,48cqw); border-radius:50%; background:radial-gradient(circle at 75% 72%,#120c2e 12%,#311865 52%,#cf8eff 75%,#ffe4ff 80%); box-shadow:-8px -6px 36px #a663ff88; animation:float 7s ease-in-out infinite alternate }
.orbit .focus::after { content:''; inset:32% -48%; border:3px solid #e6ccff; box-shadow:0 4px #a777ff,0 6px #ad66ff77; border-radius:50%; clip-path:polygon(0 0,26% 0,26% 58%,74% 58%,74% 0,100% 0,100% 100%,0 100%); transform:rotate(-18deg) }
.tempest { --c:#8cbaff; --loop:.8s }
.tempest .focus { top:39%; filter:drop-shadow(0 0 6px #92acff); animation:bolt 5s ease-in-out infinite }
.tempest i { height:16%; width:1px; rotate:14deg; background:linear-gradient(transparent,#cde6ff) }
.tide { --c:#6de9ff; --sky:#042846; --loop:9s }
.tide i { background:none; border:1px solid #aff6ff; width:calc(3 * var(--size)); height:calc(3 * var(--size)) }
.tide .ground,.tide .ground::after { content:''; inset:47% -10% -30%; background:radial-gradient(ellipse at 50% 100%,#1d91b5 52%,#81edff 53%,transparent 54%) 0 0/25% 100%; animation:waves 9s linear infinite }
.tide .ground::after { inset:10% 0 -10%; filter:brightness(.7); animation-direction:reverse; animation-duration:6s }
.synthwave { --c:#ff44be; --path:twinkle }
.synthwave .focus { border-radius:50%; background:linear-gradient(#fff57c,#ff616b,#ff10be); mask:linear-gradient(black 36%,transparent 36%),repeating-linear-gradient(black 0 7%,transparent 7% 10%); animation:breathe 3s ease infinite alternate }
.synthwave .ground { inset:64% -50% -80%; transform-origin:center top; transform:perspective(70px) rotateX(56deg); background:linear-gradient(#d853ff 1px,transparent 1px),linear-gradient(90deg,#d853ff 1px,transparent 1px),#221239; background-size:32px 16px; animation:grid-move 1.2s linear infinite }
.fireflies { --c:#ddff86; --sky:#062721; --path:drift }
.fireflies .ground { background:repeating-conic-gradient(from 330deg at 50% 110%,#022221 0deg 7deg,transparent 8deg 20deg) 0 0/67px 100%; mask:linear-gradient(transparent 62%,black) }
.fireflies i { box-shadow:0 0 4px 2px #baff51,0 0 16px 6px #dfff3588; background:white }
.meteor { --c:#8a98fd; --loop:7s }
.meteor .focus { width:min(43cqh,30cqw); border-radius:50%; box-shadow:-5cqh 2cqh 0 #fff8cc; filter:drop-shadow(0 0 9px #f4edff99); animation:float 6s ease infinite alternate }
.meteor i { rotate:-32deg; width:15%; height:1px; background:linear-gradient(to right,#fff,transparent); box-shadow:none }
.snow { --c:#d8f6ff; --sky:#24496e; --loop:7s }
.snow .ground { top:23%; background:linear-gradient(165deg,white 43%,#85a5c3 43%) }
.runes { --c:#ffc56a; --sky:#291827 }
.runes .focus { filter:drop-shadow(0 0 4px currentColor); animation:turn 35s linear infinite }
.digital { --c:#4dffb0; --sky:#041c21; --loop:3s }
.digital .sky { background:repeating-linear-gradient(#67fafa14 0 1px,transparent 1px 5px) }
.digital i { font:12px/1 monospace; height:auto; width:auto; writing-mode:vertical-rl; background:none; text-shadow:0 0 5px currentColor; box-shadow:none; mask:linear-gradient(transparent,black) }
:is(.aurora,.orbit,.synthwave) i { animation-name:twinkle }
:is(.tempest,.snow,.digital) i { animation-name:fall }
.sakura i { animation-name:blossom }
.fireflies i { animation-name:drift }
.meteor i { animation-name:shoot }
@keyframes rise { 0% { top:105%; transform:translateX(-1cqw) } 60% { transform:translateX(1cqw); opacity:1 } 100% { top:-6%; transform:translateX(-2cqw); opacity:0 } }
@keyframes fall { from { top:-35%; transform:translateX(4cqw) } to { top:110%; transform:translateX(-3cqw) } }
@keyframes blossom { 0% { top:-15%; transform:translateX(15cqw) rotate(0) } 55% { transform:translateX(-3cqw) rotate(180deg) scaleX(.3) } 100% { top:115%; transform:translateX(-7cqw) rotate(340deg) } }
@keyframes drift { 0%,100% { opacity:0 } 35% { opacity:1; transform:translate(3cqw,-12cqh) } 75% { opacity:.64; transform:translate(-1cqw,-20cqh) } }
@keyframes shoot { 0%,16%,100% { opacity:0 } 3% { opacity:1 } 16%,100% { transform:translateX(-220%) } }
@keyframes twinkle { 50% { opacity:.12; transform:scale(.6) } }
@keyframes bolt { 0%,38%,65%,100% { opacity:.16 } 45% { opacity:1 } }
@keyframes turn { to { transform:rotate(1turn) } }
@keyframes float { from { transform:translateY(-8%) } to { transform:translateY(8%) rotate(9deg) } }
@keyframes sway { to { transform:rotate(-5deg) } }
@keyframes breathe { to { transform:scale(1.08); filter:brightness(1.35) } }
@keyframes curtain { from { transform:skewX(18deg) rotate(10deg) } to { transform:skewX(-25deg) rotate(-8deg) scaleY(1.4) } }
@keyframes waves { to { background-position:calc(100% / 3) 0 } }
@keyframes grid-move { to { background-position:0 16px } }
button:not(:hover,:focus-visible) .mini *,button:not(:hover,:focus-visible) .mini ::before,button:not(:hover,:focus-visible) .mini ::after { animation-play-state:paused }
@media(prefers-reduced-motion:reduce) {
  .scene *,.scene ::before,.scene ::after { animation:none!important }
  .meteor i { width:2px }
}
</style>
