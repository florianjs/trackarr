<template>
  <AdminApiRest v-if="selected === 'api'" />
  <AdminMcp v-else-if="selected === 'mcp'" />
  <AdminEnrichment v-else />
</template>

<script setup lang="ts">
const { selected } = useAdminNavigation();
</script>
