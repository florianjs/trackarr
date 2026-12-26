/**
 * Data several components need on the same page and from one page to the
 * next (branding, categories, description policy): one request for all of
 * them, kept for a minute, or for BROWSER_CACHE_SECONDS (five minutes by
 * default) for what admins rarely change.
 *
 * Without this, a component mounted on a later navigation asks again for
 * what another one fetched seconds before: about half of the requests of a
 * click were such repeats (December 2026 load audit).
 */
const MAX_AGE_MS = 60_000;
const RARELY_CHANGED = new Set(['/api/categories', '/api/description-policy']);

export function useSharedFetch<T>(url: string, options: { lazy?: boolean; server?: boolean } = {}) {
  const fetchedAt = useState<Record<string, number>>('shared-fetch-at', () => ({}));
  const key = `shared:${url}`;
  // Read by the server while it renders the page, then sent with it
  const rarelyChangedMs = useState('shared-fetch-max-age', () =>
    browserCacheMs(import.meta.server ? process.env.BROWSER_CACHE_SECONDS : undefined));
  const maxAge = RARELY_CHANGED.has(url) ? rarelyChangedMs.value : MAX_AGE_MS;
  const load = usePageLoader<T>(url);
  return useAsyncData(key, async (app, context) => {
    const data = await load(app, context);
    // Also during the server render: the first click reuses the page's data
    fetchedAt.value[key] = Date.now();
    return data;
  }, {
    lazy: options.lazy ?? false,
    server: options.server ?? true,
    getCachedData: (cacheKey, nuxtApp, context) => {
      // An explicit refresh() always asks the server
      if (context.cause !== 'initial') return undefined;
      // Reuse a completed read within this render and during hydration.
      if (import.meta.server || nuxtApp.isHydrating) return nuxtApp.payload.data[cacheKey];
      const at = fetchedAt.value[cacheKey];
      return at && Date.now() - at < maxAge ? nuxtApp.payload.data[cacheKey] : undefined;
    },
  });
}
