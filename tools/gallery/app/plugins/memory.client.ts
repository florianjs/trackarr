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
    const network = window.fetch.bind(window);

    window.fetch = async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const local = url.origin === window.location.origin;
      if (local && url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/_nuxt_icon/')) {
        const text = await request.text();
        try {
          return Response.json(await api(request.method, url.pathname, text ? JSON.parse(text) : undefined) ?? null);
        } catch (error) {
          const { statusCode = 500, message } = error as { statusCode?: number; message: string };
          return Response.json({ statusCode, message }, { status: statusCode });
        }
      }
      if (request.method !== 'GET' || !local) throw new Error(`Blocked by the gallery: ${request.method} ${request.url}`);
      return network(request);
    };
    navigator.sendBeacon = () => false;
  },
});
