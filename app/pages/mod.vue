<template>
  <div class="flex flex-col md:flex-row gap-6 md:gap-8">
    <!-- Sidebar -->
    <aside class="w-full md:w-64 flex-shrink-0">
      <div class="md:sticky md:top-24 space-y-1">
        <div class="hidden md:block px-3 mb-4">
          <h2
            class="text-xs font-bold text-text-muted"
          >
            {{ t('mod.layout.title') }}
          </h2>
        </div>

        <!-- Small screens: one row that scrolls sideways, so each page starts with its content -->
        <nav ref="menu" :aria-label="t('mod.layout.title')" class="flex gap-1 overflow-x-auto -mx-4 px-4 pb-1 sm:-mx-6 sm:px-6 md:block md:space-y-1 md:mx-0 md:p-0">
          <NuxtLink
            v-for="item in menuItems"
            :key="item.path"
            :to="item.path"
            class="flex shrink-0 items-center gap-2 md:gap-3 px-3 py-2 max-md:min-h-[44px] whitespace-nowrap border text-sm font-medium rounded-md transition-colors"
            :aria-current="$route.path === item.path ? 'page' : undefined"
            :class="[
              $route.path === item.path
                ? 'bg-bg-secondary text-text-primary border-border'
                : 'border-transparent text-text-muted hover:text-text-primary hover:bg-bg-secondary/50',
            ]"
          >
            <Icon :name="item.icon" class="w-4 h-4" />
            {{ item.label }}
          </NuxtLink>
        </nav>
      </div>
    </aside>

    <!-- Main Content -->
    <main class="flex-1 min-w-0">
      <div class="mb-6">
        <h1
          class="text-2xl font-semibold tracking-tight text-text-primary"
        >
          {{ currentTitle }}
        </h1>
        <p class="text-sm text-text-muted mt-1">
          {{ currentDescription }}
        </p>
      </div>

      <NuxtPage />
    </main>
  </div>
</template>

<script setup lang="ts">
definePageMeta({
  middleware: 'moderator' as any,
});

const { t } = useI18n();
const route = useRoute();

const demo = useDemoMode();
const menuItems = computed(() => [
  {
    label: t('mod.nav.dashboard.label'),
    path: '/mod',
    icon: 'ph:shield-check',
    description: t('mod.nav.dashboard.description'),
  },
  {
    label: t('mod.nav.pending.label'),
    path: '/mod/pending',
    icon: 'ph:clock',
    description: t('mod.nav.pending.description'),
  },
  {
    label: t('mod.nav.users.label'),
    path: '/mod/users',
    icon: 'ph:users',
    description: t('mod.nav.users.description'),
  },
  {
    label: t('mod.nav.reports.label'),
    path: '/mod/reports',
    icon: 'ph:flag',
    description: t('mod.nav.reports.description'),
  },
  {
    label: t('mod.nav.hnr.label'),
    path: '/mod/hnr',
    icon: 'ph:lightning',
    description: t('mod.nav.hnr.description'),
  },
  ...(demo.value === false ? [{
    label: t('shoutbox.modNav.label'),
    path: '/mod/shoutbox',
    icon: 'ph:speaker-simple-slash',
    description: t('shoutbox.modNav.description'),
  }] : []),
  {
    label: t('safeguards.modNav.label'),
    path: '/mod/appeals',
    icon: 'ph:users-three',
    description: t('safeguards.modNav.description'),
  },
]);

const menu = ref<HTMLElement | null>(null);
function showCurrent() {
  const nav = menu.value;
  const link = nav?.querySelector<HTMLElement>('[aria-current]');
  if (nav && link) nav.scrollLeft += link.getBoundingClientRect().left - nav.getBoundingClientRect().left - (nav.clientWidth - link.offsetWidth) / 2;
}
onMounted(showCurrent);
watch(() => route.path, showCurrent, { flush: 'post' });

const currentItem = computed(
  () => menuItems.value.find((item) => item.path === route.path) || menuItems.value[0]
);

const currentTitle = computed(() => currentItem.value?.label || '');
const currentDescription = computed(() => currentItem.value?.description || '');
useHead({
  title: () => currentTitle.value ? currentTitle.value + ' · ' + t('mod.layout.title') : t('mod.layout.title'),
});
</script>
