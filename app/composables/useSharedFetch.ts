/**
 * Data several components need on the same page and from one page to the
 * next (branding, categories, description policy): one request for all of
 * them, kept for a minute.
 *
 * Without this, a component mounted on a later navigation asks again for
 * what another one fetched seconds before: about half of the requests of a
 * click were such repeats (December 2026 load audit).
 */
const MAX_AGE_MS = 60_000;

export function useSharedFetch<T>(url: string, options: { lazy?: boolean; server?: boolean } = {}) {
  const fetchedAt = useState<Record<string, number>>('shared-fetch-at', () => ({}));
  const key = `shared:${url}`;
  return useFetch<T>(url, {
    key,
    lazy: options.lazy ?? false,
    server: options.server ?? true,
    getCachedData: (cacheKey, nuxtApp, context) => {
      // An explicit refresh() always asks the server
      if (context.cause !== 'initial') return undefined;
      // First render in the browser: what the server already fetched
      if (nuxtApp.isHydrating) return nuxtApp.payload.data[cacheKey];
      const at = fetchedAt.value[cacheKey];
      return at && Date.now() - at < MAX_AGE_MS ? nuxtApp.payload.data[cacheKey] : undefined;
    },
    onResponse({ response }) {
      // Stamped in the browser only: the server's clock is not the visitor's
      if (import.meta.client && response.ok) fetchedAt.value[key] = Date.now();
    },
  });
}
