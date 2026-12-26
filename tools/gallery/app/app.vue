<template>
  <NuxtPage />
</template>

<script setup lang="ts">
import { APPEARANCE_LOCALES } from '../../../shared/utils/appearance';
import { stageOptions } from './utils/examples';

const { localeProperties, setLocale } = useI18n();
const options = stageOptions(window.location.search);
const { preference } = useTheme();
preference.value = options.theme;
await setLocale(APPEARANCE_LOCALES.find((code) => code === options.lang) ?? 'en');
useThemeAttribute();
useHead({ htmlAttrs: { lang: () => localeProperties.value.language, dir: () => localeProperties.value.dir ?? 'ltr' } });
</script>
