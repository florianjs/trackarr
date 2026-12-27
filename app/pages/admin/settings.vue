<template>
  <div>
    <AdminRegistration v-show="selected === 'registration'" />
    <AdminAnnouncements v-show="selected === 'announcements'" />
    <AdminFreeleech v-show="selected === 'freeleech'" />
  </div>
</template>

<script setup lang="ts">
definePageMeta({
  middleware: (to) => {
    if (to.query.section === 'telegram') {
      return navigateTo({ path: '/admin/integrations', query: to.query, hash: to.hash }, { redirectCode: 301 });
    }
  },
});

const { selected } = useAdminNavigation();
</script>
