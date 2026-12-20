<template>
  <div class="space-y-5">
    <div v-show="current === 'home'">
      <AdminAppearanceHome :live="appearance.home" @published="appearance.home = $event" />
    </div>
    <div v-show="current === 'identity'" class="member-page"><AdminBranding /></div>
    <div v-show="current === 'footer'" class="member-page"><AdminFooterLinks /></div>
  </div>
</template>

<script setup lang="ts">
const appearance = useAppearance();
const { selected: current } = useAdminNavigation();
</script>
