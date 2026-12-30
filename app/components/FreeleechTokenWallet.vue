<template>
  <section v-if="data" class="card mb-6">
    <div class="card-header">
      <h2 class="flex items-center gap-2 text-sm font-medium">
        <Icon name="ph:ticket-duotone" class="text-text-muted" aria-hidden="true" />{{ t('tokens.name') }}
      </h2>
      <span class="num text-lg font-semibold">{{ data.balance }}</span>
    </div>
    <div class="card-body space-y-4 text-sm">
      <p class="text-text-secondary">{{ t('tokens.about', { time: hoursLabel(data.hours) }) }}</p>
      <div v-if="data.active.length">
        <h3 class="text-xs font-bold text-text-muted">{{ t('tokens.running') }}</h3>
        <ul>
          <li v-for="use in data.active" :key="use.infoHash" class="flex flex-wrap justify-between gap-x-4 py-1.5">
            <NuxtLink :to="`/torrents/${use.infoHash}`" class="min-w-0 break-words hover:underline underline-offset-2">{{ use.name }}</NuxtLink>
            <span class="num text-xs text-text-muted">{{ t('tokens.until', { date: formatDate(use.expiresAt) }) }}</span>
          </li>
        </ul>
      </div>
      <details v-if="data.history.length">
        <summary class="cursor-pointer text-xs font-bold text-text-muted">{{ t('tokens.history') }}</summary>
        <ul class="divide-y divide-border text-xs">
          <li v-for="move in data.history" :key="move.id" class="flex gap-4 py-2">
            <span class="num text-text-muted whitespace-nowrap">{{ formatDate(move.createdAt) }}</span>
            <span class="min-w-0 flex-1 break-words">
              <strong>{{ t(`tokens.tx.${move.type}`) }}</strong>
              <span v-if="move.description" class="text-text-muted"> · {{ move.description }}</span>
            </span>
            <span class="num font-medium" :class="move.amount > 0 ? 'text-success' : 'text-text-muted'">{{ move.amount > 0 ? '+' : '' }}{{ move.amount }}</span>
          </li>
        </ul>
      </details>
    </div>
  </section>
</template>

<script setup lang="ts">
const { t, locale } = useI18n();
const { data } = await useFetch('/api/freeleech/tokens');

const formatDate = (value: string | number) =>
  new Date(value).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' });
function hoursLabel(hours: number) {
  const days = hours % 24 === 0;
  return (days ? hours / 24 : hours).toLocaleString(locale.value, {
    style: 'unit', unit: days ? 'day' : 'hour', unitDisplay: 'long',
  });
}
</script>
