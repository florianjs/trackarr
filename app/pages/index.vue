<template>
  <HomeDashboard :home="home" />
</template>

<script setup lang="ts">
import { homeSettingsKey } from '~/utils/home';

const home = inject(homeSettingsKey)!;
const { t } = useI18n();
useHead({ title: () => t('shell.nav.home') });
</script>
