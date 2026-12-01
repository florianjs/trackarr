/**
 * Data several components need on the same page and from one page to the
 * next (branding, categories, description policy): one request for all of
 * them, kept for a minute.
 *
 * Pages are rendered in the browser: without this, every component asking
 * for the same URL sent its own request on each full page load, and again on
 * each navigation.
 */
const MAX_AGE_MS = 60_000;

export function useSharedFetch<T>(url: string, options: { lazy?: boolean } = {}) {
  const fetchedAt = useState<Record<string, number>>('shared-fetch-at', () => ({}));
  const key = `shared:${url}`;
  return useFetch<T>(url, {
    key,
    lazy: options.lazy ?? false,
    // Only on a first use: an explicit refresh() always asks the server
    getCachedData: (cacheKey, nuxtApp, context) => {
      if (context.cause !== 'initial') return undefined;
      const at = fetchedAt.value[cacheKey];
      return at && Date.now() - at < MAX_AGE_MS ? nuxtApp.payload.data[cacheKey] : undefined;
    },
    onResponse({ response }) {
      if (response.ok) fetchedAt.value[key] = Date.now();
    },
  });
}
