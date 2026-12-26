import { createMemoryApi, stageOptions } from '../utils/examples';

/**
 * Answers every request of the site from memory. Whatever is not known here is
 * refused, never passed on. Only reads of files and icons of this dev server
 * may use the network, and the content policy blocks other hosts.
 */
export default defineNuxtPlugin({
  name: 'gallery:memory',
  enforce: 'pre',
  setup(nuxtApp) {
    const { plugin, state } = stageOptions(window.location.search);
    const api = createMemoryApi(plugin, state, (key) => (nuxtApp.$i18n as { t: (key: string) => string }).t(key));
    const calls: string[] = [];
    Object.assign(window, { galleryCalls: calls });

    const answer = async (request: unknown, options: { method?: string; body?: unknown } = {}) => {
      const method = (options.method ?? 'GET').toUpperCase();
      const path = new URL(String(request), window.location.origin).pathname;
      calls.push(`${method} ${path}`);
      return JSON.parse(JSON.stringify(await api(method, path, options.body) ?? null)) as unknown;
    };
    const memory = Object.assign(answer, {
      raw: async (request: unknown, options?: { method?: string; body?: unknown }) => ({ _data: await answer(request, options), status: 200, headers: new Headers() }),
      create: () => memory,
      native: window.fetch,
    }) as unknown as typeof $fetch;
    globalThis.$fetch = memory;

    const network = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const icon = url.pathname.startsWith('/api/_nuxt_icon/');
      if (request.method !== 'GET' || url.origin !== window.location.origin || (url.pathname.startsWith('/api/') && !icon)) {
        return Promise.reject(new Error('Blocked by the gallery: ' + request.method + ' ' + request.url));
      }
      return network(request);
    };
    navigator.sendBeacon = () => false;
  },
});
