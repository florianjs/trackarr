<template>
  <span class="portrait" :class="{ framed: icon, large, compact }" :style="icon ? { '--frame': frameColor(icon) } : {}">
    <UserAvatar :name="name" :url="url" size="lg" class="face" />
    <AvatarRing v-if="ring" :value="ring" class="ring-art" />
    <img v-if="icon" class="medal" :src="trophyArt(icon, image)" alt="" />
  </span>
</template>

<script setup lang="ts">
import { frameColor, trophyArt } from '~~/shared/utils/trophies';
defineProps<{ name: string; url?: string | null; large?: boolean; compact?: boolean; ring?: number; icon?: number; image?: string | null }>();
</script>

<style scoped>
.portrait { position:relative; flex:none; display:block; padding:3px; border-radius:50%; background:rgb(var(--ink)/.1) }
.portrait.framed { background:conic-gradient(var(--frame),#fff,var(--frame),#413047,var(--frame),#fff,var(--frame)) }
.face { width:56px; height:56px; border:2px solid rgb(var(--surface)) }
.large .face { width:clamp(78px,9vw,108px); height:auto; aspect-ratio:1; font-size:26px }
.ring-art { position:absolute; width:139%; max-width:none; height:139%; left:-19.5%; top:-19.5%; pointer-events:none }
.portrait:has(.ring-art) { margin:12px }
.large:has(.ring-art) { margin:20px }
.compact { padding:0; align-self:flex-start }
.compact .face { width:36px; height:36px; font-size:13px }
.compact:has(.ring-art) { margin:5px 0 }
.medal { position:absolute; width:48%; bottom:-5%; inset-inline-end:-6%; border-radius:50%; border:1px solid var(--frame) }
</style>
