import type { HomeSettings } from '~~/shared/utils/appearance';
import type { HomePoster } from '~/utils/home';

// Re-evaluate only selection changes. Typing a caption never queries the server.
export function useHomeSelection(home: () => HomeSettings) {
  const selection = computed(() => {
    const { source, picks, rule, bannerHash } = home();
    return { source, picks, rule, bannerHash };
  });
  return useFetch<HomePoster[]>('/api/admin/appearance/selection', {
    method: 'POST', body: selection, key: 'home:selection:' + useId(),
  });
}
