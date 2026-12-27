<template>
  <div class="space-y-6">
    <AdminEnrichment v-if="selected === 'metadata'" />
    <AdminApiRest v-else-if="selected === 'api'" />
    <AdminMcp v-else-if="selected === 'mcp'" />
    <AdminTorznab v-else-if="selected === 'torznab'" />
    <AdminTelegram v-else-if="selected === 'telegram'" />
  </div>
</template>

<script setup lang="ts">
const { selected } = useAdminNavigation();
</script>
