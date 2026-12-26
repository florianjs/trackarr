import { useNotificationStore } from '~/stores/notifications';
import type { WatchType, WatchedIds } from '~~/shared/utils/watchlist';

/**
 * What the signed-in member has on their watchlist, shared by every bookmark
 * button. Asked once per page load, whatever the number of buttons.
 */
export const useWatchlist = defineStore('watchlist', () => {
  const { user } = useUserSession();
  const { data: site } = useNuxtData<{ watchlistEnabled?: boolean }>('shared:/api/branding');
  const enabled = computed(() => site.value?.watchlistEnabled !== false);
  const ids = ref<WatchedIds>({ torrent: {}, uploader: {} });
  const busy = ref(new Set<string>());
  let loading: Promise<boolean> | undefined;

  // Signing out and in again keeps this store alive: never show one member's
  // list to the next, nor let a late answer to the first one in.
  let session = 0;
  watch([() => user.value?.id, enabled], () => {
    session++;
    loading = undefined;
    ids.value = { torrent: {}, uploader: {} };
    busy.value = new Set();
  }, { flush: 'sync' });

  /** False when the list could not be read: an empty list is not the same thing */
  function load(): Promise<boolean> {
    if (!enabled.value) return Promise.resolve(false);
    const current = session;
    loading ??= $fetch<WatchedIds>('/api/watchlist/ids').then((value) => {
      if (current !== session) return false;
      ids.value = value;
      return true;
    }, () => {
      // The next button to appear, or the next click, asks again
      if (current === session) loading = undefined;
      return false;
    });
    return loading;
  }

  const has = (type: WatchType, target: string) => target in ids.value[type];

  /** Shows the new state at once, and puts the old one back if the server refuses */
  async function toggle(type: WatchType, target: string, t: (key: string) => string): Promise<boolean> {
    const key = `${type}:${target}`;
    if (busy.value.has(key)) return false;
    busy.value.add(key);
    const notices = useNotificationStore();
    const current = session;
    if (!await load()) {
      if (current === session) {
        busy.value.delete(key);
        notices.error(t('watchlist.failed'));
      }
      return false;
    }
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
        if (current === session) ids.value[type][target] = row.id;
      }
      if (current !== session) return false;
      notices.success(t(`watchlist.${id !== undefined ? 'removed' : 'added'}.${type}`));
      return true;
    } catch (error) {
      if (current !== session) return false;
      if (id !== undefined) ids.value[type][target] = id;
      else delete ids.value[type][target];
      const full = (error as { statusCode?: number }).statusCode === 409;
      notices.error(t(full ? 'watchlist.full' : 'watchlist.failed'));
      return false;
    } finally {
      if (current === session) busy.value.delete(key);
    }
  }

  return { enabled, ids, load, has, toggle };
});
