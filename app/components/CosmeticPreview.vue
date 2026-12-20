<template>
  <div class="sample">
    <ProfileBanner v-if="type==='profile_banner'" class="absolute inset-0" :value="value" />
    <MemberPortrait v-if="type==='avatar_frame'" :ring="value" :name="name" :url="url" />
    <strong v-if="type==='name_color'" class="truncate"><MemberName :value="value">{{ name }}</MemberName></strong>
  </div>
</template>
<script setup lang="ts">

defineProps<{type:string; value:number; name:string; url?:string|null}>();
</script>
<style scoped>
.sample { position:relative; overflow:hidden; display:flex; align-items:center; justify-content:center; min-height:94px; border-radius:12px; background:radial-gradient(ellipse at center,rgb(var(--free)/.14),transparent); font-size:18px }
.sample :deep(.landscape) { position:absolute }
</style>
