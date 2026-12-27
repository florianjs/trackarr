<script setup lang="ts">
const route = useRoute();
const tab = typeof route.query.section === 'string' ? route.query.section : 'config';
await navigateTo({ path: '/admin/integrations', query: { section: 'torznab', tab } }, { redirectCode: 301 });
</script>
