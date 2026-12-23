import type { HomeSettings } from '~~/shared/utils/appearance';
import type { HomePoster } from '~/utils/home';

// Re-evaluate only selection changes. Typing a caption never queries the server.
export function useHomeSelection(home: () => HomeSettings) {
  // The editor sends a new copy of the settings on every move of a slider: keep
  // the same object, or each one is a request and the DDoS guard bans the admin.
  type Selection = Pick<HomeSettings, 'source' | 'picks' | 'rule' | 'bannerHash'>;
  const selection = computed<Selection>((previous) => {
    const { source, picks, rule, bannerHash } = home();
    const next = { source, picks, rule, bannerHash };
    return previous && JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
  });
  return useFetch<HomePoster[]>('/api/admin/appearance/selection', {
    method: 'POST', body: selection, key: 'home:selection:' + useId(),
  });
}
