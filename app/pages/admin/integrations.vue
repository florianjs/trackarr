<template>
  <div class="space-y-6">
    <AdminEnrichment v-if="selected === 'metadata'" />
    <AdminMcp v-else-if="selected === 'mcp'" />
    <AdminTorznab v-else-if="selected === 'torznab'" />
  </div>
</template>

<script setup lang="ts">
const { selected } = useAdminNavigation();
</script>
