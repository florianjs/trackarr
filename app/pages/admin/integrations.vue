<template>
  <AdminApiRest v-if="selected === 'api'" />
  <AdminEnrichment v-else />
</template>

<script setup lang="ts">
const { selected } = useAdminNavigation();
</script>
