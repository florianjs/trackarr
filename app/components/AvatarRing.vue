<template>
  <span aria-hidden="true" class="avatar-ornament" :class="effect?.[1]" :style="effect && {'--aura':effect[0]}">
    <img :src="'/frames/'+(effect?.[2] ?? value)+'.webp'" alt="" />
    <template v-if="effect"><i /><b /><em /></template>
  </span>
</template>
<script setup lang="ts">
const props = defineProps<{value:number}>();
// Artwork stays anchored to the face. Only the surrounding light moves.
const effects = [
  ['#8bff75','nova',1], ['#56dfff','storm',2], ['#ff6218','fire',3], ['#da52ff','glyph',4],
  ['#ffbe29','sun',5], ['#99bdff','nova',6], ['#ff86c1','petal',7], ['#00caff','sonar',8],
  ['#ffa247','glyph',9], ['#ff39d6','bass',27], ['#00ffab','storm',11], ['#ffdf95','nova',12],
  ['#2cf3ff','plasma',13], ['#ae58ff','glyph',14], ['#ff3131','flame',15], ['#ffd751','glyph',16],
] as const;
const effect = computed(() => effects[props.value-33]);
</script>
<style scoped>
.avatar-ornament { display:inline-block; pointer-events:none; isolation:isolate; color:var(--aura) }
img,i,b,em { position:absolute; inset:0; width:100%; height:100% }
i,b,em { border-radius:50% }
i { background:repeating-conic-gradient(transparent 0deg 65deg,currentColor 112deg,#fff 119deg,transparent 120deg);
  mask:radial-gradient(closest-side,transparent 70%,black 75%,transparent 84%); mix-blend-mode:screen }
b { background:radial-gradient(circle at 50% 9%,white 1%,currentColor 1.8%,transparent 3%),
  radial-gradient(circle at 14% 70%,#fff 1%,currentColor 2%,transparent 3%),
  radial-gradient(circle at 92% 39%,white 1%,currentColor 1.6%,transparent 3%);
  filter:drop-shadow(0 0 3px currentColor) }
em { background:radial-gradient(closest-side,transparent 64%,currentColor 81%,transparent 100%); opacity:.52; z-index:-1 }
.glyph i { background:repeating-conic-gradient(transparent 0 4deg,currentColor 4deg 6deg,transparent 6deg 9deg,#fff 9deg 10deg); mask:radial-gradient(closest-side,transparent 87%,#000 88% 94%,transparent 95%) }
.glyph b { outline:1px solid currentColor; outline-offset:-4px }
.fire em { background:repeating-conic-gradient(transparent 0deg,currentColor 9deg,transparent 13deg); mask:radial-gradient(closest-side,transparent 60%,#000 77%,transparent); filter:blur(1px) }
.storm b { background:repeating-conic-gradient(#fff 0deg,currentColor 2deg,transparent 6deg 24deg); mask:radial-gradient(closest-side,transparent 82%,black 89%,transparent 95%) }
.plasma i { background:repeating-conic-gradient(white 0deg,currentColor 4deg 24deg,transparent 25deg 44deg); mask:radial-gradient(closest-side,transparent 82%,black 85% 88%,transparent 91%) }
.plasma b { border:1px dashed currentColor }
.sonar i,.sonar b { background:none; mask:none; border:2px solid currentColor }
.bass i { background:repeating-conic-gradient(currentColor 0deg 3deg,transparent 3deg 7deg); mask:radial-gradient(closest-side,transparent 76%,black 78% 96%,transparent 99%) }
.petal b,.flame b { background:radial-gradient(ellipse 4% 2% at 15% 34%,currentColor 75%,transparent),radial-gradient(ellipse 3% 4% at 82% 65%,currentColor 75%,transparent),radial-gradient(ellipse 2% 3% at 16% 77%,#fff 75%,transparent) }
.sun i { background:repeating-conic-gradient(currentColor,white 2deg,transparent 5deg 12deg); mask:radial-gradient(closest-side,transparent 68%,#000 77%,transparent) }
@media(prefers-reduced-motion:no-preference) {
  i { animation:orbit 3s linear infinite }
  b { animation:orbit 5s linear infinite reverse }
  em { animation:pulse 1.7s ease-in-out infinite alternate }
  .fire em { animation:flare 1.3s ease-in-out infinite alternate }
  .storm i { animation-duration:1.55s }
  .petal b { animation:scatter 3.2s ease-in-out infinite }
  .flame b { animation:scatter 1.65s ease-out infinite reverse }
  .sonar i,.sonar b { animation:wave-ring 2.4s ease-out infinite }
  .sonar b { animation-delay:-1.2s }
  .bass i { animation:beat 1.2s ease-in-out infinite }
  .sun i { animation:orbit 19s linear infinite, pulse 2s ease-in-out infinite alternate; animation-composition:replace,add }
  .glyph i { animation-duration:14s }
  .plasma b { animation-duration:12s }
}
@keyframes scatter { 0% { opacity:0; transform:translate(5%,-24%) } 45% { opacity:1 } 100% { opacity:0; transform:translate(-5%,26%) rotate(18deg) } }
@keyframes wave-ring { from { transform:scale(.7) } to { transform:scale(1.13); opacity:0 } }
@keyframes beat { 0%,32%,64%,100% { transform:scale(.95) } 16%,48% { transform:scale(1.09) } }
@keyframes orbit { to { transform:rotate(1turn) } }
@keyframes pulse { from { opacity:.25; transform:scale(.91) } to { opacity:.85; transform:scale(1.09) } }
@keyframes flare { from { opacity:.48; transform:scale(.94) } to { opacity:1; transform:scale(1.14) rotate(23deg) } }
</style>
