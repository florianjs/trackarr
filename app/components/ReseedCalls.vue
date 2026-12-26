<template>
  <div v-if="calls.length" class="mb-4 grid gap-2" data-reseed>
    <FeatureHint v-slot="{ dismiss }" feature="reseed">
      <button class="underline font-semibold" @click="expanded = true; dismiss()">{{ t('rarity.calls') }}</button>
    </FeatureHint>
    <section class="card p-4 text-sm">
      <button class="flex items-center gap-2 font-semibold" :aria-expanded="expanded" @click="expanded = !expanded">
        <Icon name="ph:lifebuoy" class="text-xl" />{{ t('rarity.calls') }} ({{ calls.length }})
        <Icon :name="expanded ? 'ph:caret-up' : 'ph:caret-down'" />
      </button>
      <div v-if="expanded">
        <NuxtLink class="inline-block mt-2 text-free hover:underline" to="/rescue">{{ t('plugins.rescue') }} ↗</NuxtLink>
        <p class="mt-2 max-w-prose">{{ t('monitor.seed') }}</p>
        <ul class="mt-3 grid gap-2">
          <li v-for="row in calls" :key="row.hash">
            <NuxtLink :to="'/torrents/' + row.hash" class="underline [overflow-wrap:anywhere]">{{ row.name }}</NuxtLink>
          </li>
        </ul>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
const { t } = useI18n();
const expanded = ref(false);
const calls = ref<{hash:string; name:string}[]>([]);
const demo = useDemoMode();
let timer: ReturnType<typeof setInterval> | undefined;
async function load() {
  if (demo.value || document.hidden) { calls.value = []; return; }
  calls.value = await $fetch<{hash:string;name:string}[]>('/api/reseed').catch(() => []);
}
onMounted(() => {
  void load();
  timer = setInterval(load, 120_000);
  document.addEventListener('visibilitychange', load);
});
onUnmounted(() => {
  clearInterval(timer);
  document.removeEventListener('visibilitychange', load);
});
</script>
