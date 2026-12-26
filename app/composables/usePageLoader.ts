type Source = () => Promise<unknown>;

/**
 * SSR can read a small set of endpoints on the page request itself. Browser
 * navigation, refreshes and all other URLs still use their normal API routes.
 */
export function usePageLoader<T>(url: string) {
  const sources = useRequestEvent()?.context.pageData;
  if (sources && Object.hasOwn(sources, url)) return () => readSource<T>(sources[url]);
  const request = useRequestFetch();
  return (_app: unknown, { signal }: { signal: AbortSignal }) => request<T>(url, { signal });
}

/** The same for useFetch, as its `$fetch` option: the query is part of the URL */
export function usePageFetch() {
  const sources = useRequestEvent()?.context.pageData;
  const request = useRequestFetch();
  const read = (url: string, options: { query?: Record<string, unknown> } = {}) => {
    const query = Object.entries(options.query ?? {}).filter(([, value]) => value !== undefined);
    const full = url + '?' + new URLSearchParams(query.map(([key, value]) => [key, String(value)]));
    return sources && Object.hasOwn(sources, full) ? readSource(sources[full]) : request(url, options);
  };
  return read as typeof $fetch;
}

async function readSource<T>(source: Source): Promise<T> {
  try {
    // Match the API wire format, including ISO dates and omitted fields.
    return JSON.parse(JSON.stringify(await source()));
  } catch (error) {
    // Never serialize a database error or a stack trace in the page payload.
    // A refusal keeps its status: a page that does not exist is still a 404.
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    throw createError({ statusCode: status >= 400 && status < 500 ? status : 500, message: 'Page data unavailable' });
  }
}
