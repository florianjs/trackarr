/**
 * SSR can read a small set of endpoints on the page request itself. Browser
 * navigation, refreshes and all other URLs still use their normal API routes.
 */
export function usePageLoader<T>(url: string) {
  const sources = useRequestEvent()?.context.pageData;
  if (sources && Object.hasOwn(sources, url)) {
    return async (): Promise<T> => {
      try {
        // Match the API wire format, including ISO dates and omitted fields.
        return JSON.parse(JSON.stringify(await sources[url]()));
      } catch {
        // Never serialize a database error or a stack trace in the page payload.
        throw createError({ statusCode: 500, message: 'Page data unavailable' });
      }
    };
  }
  const request = useRequestFetch();
  return (_app: unknown, { signal }: { signal: AbortSignal }) => request<T>(url, { signal });
}
