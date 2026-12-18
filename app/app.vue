<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>

<script setup lang="ts">
// Light/dark/system theme on <html>, for every layout (auth pages included)
useThemeAttribute();

// lang and dir on <html>: Arabic reads right to left (issue #167)
const { localeProperties } = useI18n();
useHead({
  htmlAttrs: {
    lang: () => localeProperties.value.language,
    dir: () => localeProperties.value.dir ?? 'ltr',
  },
});
</script>
