<template>
  <div class="mx-auto max-w-2xl space-y-4">
    <h1 class="text-2xl font-semibold">{{ t('creditsPage.title') }}</h1>
    <section v-if="branding?.artworkCreditsVisible || branding?.tvmazeCredit" class="card">
      <div class="card-body space-y-4">
        <h2 class="text-base font-semibold">{{ t('creditsPage.artworkTitle') }}</h2>
        <template v-if="branding.artworkCreditsVisible">
          <a href="https://www.themoviedb.org" rel="noopener noreferrer" class="inline-block">
            <img src="/credits/tmdb.svg" alt="The Movie Database" width="116" height="15">
          </a>
          <p class="text-sm text-text-muted">{{ t('creditsPage.tmdbNotice') }}</p>
        </template>
        <div class="flex flex-wrap gap-4 text-sm underline">
          <a v-if="branding.artworkCreditsVisible" href="https://anilist.co/" rel="noopener noreferrer">AniList</a>
          <a v-if="branding.tvmazeCredit" href="https://www.tvmaze.com/" rel="noopener noreferrer">TVmaze (CC BY-SA)</a>
        </div>
      </div>
    </section>
    <p v-else class="text-sm text-text-muted">{{ t('creditsPage.empty') }}</p>
  </div>
</template>

<script setup lang="ts">
const { t } = useI18n();
const { data: branding } = await useSharedFetch<{ artworkCreditsVisible?: boolean; tvmazeCredit?: boolean }>('/api/branding');
useHead({ title: () => t('creditsPage.title') });
</script>
