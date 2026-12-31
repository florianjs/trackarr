<template>
  <div>
    <AdminRegistration v-show="selected === 'registration'" />
    <AdminAnnouncements v-show="selected === 'announcements'" />
    <div v-show="selected === 'freeleech'">
      <AdminFreeleech />
      <AdminFreeleechTokens />
    </div>
    <AdminMedia v-if="selected === 'media'" />
    <AdminTelegram v-show="selected === 'telegram'" />
    <AdminTorrentArchive v-if="selected === 'archive'" />
  </div>
</template>

<script setup lang="ts">
const { selected } = useAdminNavigation();
</script>
