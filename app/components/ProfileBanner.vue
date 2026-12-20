<template>
  <div aria-hidden="true" class="landscape" :class="{ drifting: animatedCosmetic('profile_banner',value), snow:value===26, aurora:[18,29,36].includes(value), storm:value===25, rain:[15,25,34,37].includes(value), petals:[19,27,32,35].includes(value), speed:[21,23,28,31].includes(value) }" :style="{backgroundImage:bannerStyle(value)}" />
</template>
<script setup lang="ts">
import { animatedCosmetic, bannerStyle } from '~~/shared/utils/cosmetics';
defineProps<{value:number}>();
</script>
<style scoped>
.landscape { overflow:hidden; position:relative; background-size:cover; background-position:center }
.drifting::before,.drifting::after { content:''; position:absolute; inset:0; mix-blend-mode:screen }
.drifting::before { background:radial-gradient(circle,#fff 0.6px,transparent 1.6px) 0 0/69px 47px,radial-gradient(circle,#ffe6bc 1px,transparent 2px) 9px 16px/113px 81px; opacity:.72 }
.drifting::after { background:linear-gradient(115deg,transparent 32%,#ffe4fc55 48%,transparent 60%); background-size:260% 100% }
.rain::before { background:linear-gradient(transparent,#b6fbff98) 0 0/1px 14px; mask:repeating-linear-gradient(105deg,black 0 1px,transparent 1px 14px,black 14px 15px,transparent 15px 34px); opacity:.5 }
.petals::before { background:radial-gradient(ellipse 4px 2px,#ffc0d8,transparent) 0 0/79px 69px, radial-gradient(ellipse 2px 4px,#ffcea9,transparent) 28px 8px/121px 84px }
.speed::before { background:radial-gradient(ellipse 60px 1px,#fff,transparent) 0 0/510px 58px,radial-gradient(ellipse 130px 1px,#ffdcc0,transparent) 50px 16px/790px 88px }
.snow::before { background:radial-gradient(circle,#fff 1px,transparent 2px) 0 0/61px 43px,radial-gradient(circle,#fffe 2px,transparent 3px) 0 0/91px 64px }
.aurora::after { background:linear-gradient(110deg,transparent 25%,#39ffb676,#8e84ff80 62%,transparent 75%); mask:linear-gradient(black,transparent) }
.storm::after { background:radial-gradient(ellipse at 68% 0%,#d1e4ff,transparent 60%) }
@media(prefers-reduced-motion:no-preference) {
  .drifting { animation:parallax 20s ease-in-out infinite alternate }
  .drifting::before { animation:dust 10s linear infinite }
  .rain::before { animation:rain .55s linear infinite }
  .petals::before { animation:petals 7s linear infinite }
  .speed::before { animation:speed 3s linear infinite }
  .drifting::after { animation:rays 9s ease-in-out infinite }
  .snow::before { animation:snowfall 6s linear infinite }
  .aurora::after { animation:curtain 6s ease-in-out infinite alternate }
  .storm::after { animation:lightning 6s ease-in-out infinite }
}
@keyframes snowfall { to { background-position:61px 129px,-91px 256px } }
@keyframes curtain { from { transform:skewX(-20deg) translateX(-20%) } to { transform:skewX(25deg) translateX(20%) } }
@keyframes lightning { 0%,48%,68%,100% { opacity:.06 } 54% { opacity:.74 } }
@keyframes rain { to { background-position:0 56px } }
@keyframes petals { to { background-position:79px 138px,149px 92px } }
@keyframes speed { to { background-position:-510px 0,-740px 16px } }
@keyframes dust { to { background-position:69px -47px,-104px -65px } }
@keyframes rays { to { background-position:100% 50% } }
@keyframes parallax { from { background-position:30% 50% } to { background-position:70% 50% } }
</style>
