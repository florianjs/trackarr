import { useNotificationStore } from '~/stores/notifications';
import type { WatchType, WatchedIds } from '~~/shared/utils/watchlist';

/**
 * What the signed-in member has on their watchlist, shared by every bookmark
 * button. Asked once per page load, whatever the number of buttons.
 */
export const useWatchlist = defineStore('watchlist', () => {
  const ids = ref<WatchedIds>({ torrent: {}, uploader: {} });
  const busy = ref(new Set<string>());
  let loading: Promise<void> | undefined;

  function load() {
    loading ??= $fetch<WatchedIds>('/api/watchlist/ids')
      .then((value) => { ids.value = value; })
      // The next button to appear asks again
      .catch(() => { loading = undefined; });
    return loading;
  }

  const has = (type: WatchType, target: string) => target in ids.value[type];

  /** Shows the new state at once, and puts the old one back if the server refuses */
  async function toggle(type: WatchType, target: string, t: (key: string) => string): Promise<boolean> {
    const key = `${type}:${target}`;
    if (busy.value.has(key)) return false;
    busy.value.add(key);
    const notices = useNotificationStore();
    await load();
    const id = ids.value[type][target];
    try {
      if (id !== undefined) {
        delete ids.value[type][target];
        await $fetch(`/api/watchlist/${id}`, { method: 'DELETE' });
      } else {
        ids.value[type][target] = '';
        const row = await $fetch<{ id: string }>('/api/watchlist', {
          method: 'POST', body: { targetType: type, targetId: target },
        });
        ids.value[type][target] = row.id;
      }
      notices.success(t(`watchlist.${id !== undefined ? 'removed' : 'added'}.${type}`));
      return true;
    } catch (error) {
      if (id !== undefined) ids.value[type][target] = id;
      else delete ids.value[type][target];
      const full = (error as { statusCode?: number }).statusCode === 409;
      notices.error(t(full ? 'watchlist.full' : 'watchlist.failed'));
      return false;
    } finally {
      busy.value.delete(key);
    }
  }

  return { ids, load, has, toggle };
});
