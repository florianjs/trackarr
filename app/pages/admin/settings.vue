<template>
  <div>
    <AdminRegistration v-show="selected === 'registration'" />
    <AdminAnnouncements v-show="selected === 'announcements'" />
    <AdminFreeleech v-show="selected === 'freeleech'" />
  </div>
</template>

<script setup lang="ts">
const { selected } = useAdminNavigation();
</script>
