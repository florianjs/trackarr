import { pageNumber } from '~~/shared/utils/listPages';

export function useListPage(key = 'page') {
  const route = useRoute();
  const router = useRouter();
  const target = (n: number) => ({ query: { ...route.query, [key]: n > 1 ? String(n) : undefined } });
  const page = computed({
    get: () => pageNumber(route.query[key]),
    set: (n: number) => { void router.push(target(n)); },
  });

  // Correct old bookmarks and pages emptied by moderation without a history loop.
  function clampPage(last: () => number | undefined) {
    if (import.meta.client) {
      watch(last, pages => {
        if (pages != null && page.value > Math.max(1, pages)) {
          void router.replace(target(pages));
        }
      }, { immediate: true });
    }
  }
  return { page, clampPage };
}
