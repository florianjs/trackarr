import { fileURLToPath } from 'node:url';

const site = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Local gallery of the plugins: the real components with made-up data. A
 * separate Nuxt app on top of the site, so nothing here can reach its build.
 * Start it with: npx nuxt dev tools/gallery
 */
export default defineNuxtConfig({
  extends: [site],
  ssr: false,
  compatibilityDate: '2025-07-15',
  devtools: { enabled: false },
  telemetry: false,
  tailwindcss: { cssPath: site + 'app/assets/css/main.css', configPath: site + 'tailwind.config.ts' },
  devServer: { host: '127.0.0.1', port: 3400 },
  app: {
    head: {
      title: 'Plugin gallery',
      meta: [{
        'http-equiv': 'Content-Security-Policy',
        content: "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; form-action 'none'",
      }],
    },
  },
  hooks: {
    // Of the site's pages, only those that show a plugin
    'pages:extend'(pages) {
      const kept = pages.filter((page) => page.file?.startsWith(site + 'tools/gallery/')
        || ['/launch', '/auth/register', '/watchlist'].includes(page.path));
      pages.splice(0, pages.length, ...kept);
    },
    'app:resolve'(app) {
      const own = (path: string) => path.startsWith(site + 'app/');
      app.middleware = app.middleware.filter((item) => !own(item.path));
      app.plugins = app.plugins.filter((item) => !own(item.src));
      app.layouts = {};
    },
    // No route, job or database of the site
    'nitro:config'(config) {
      config.scanDirs = [];
    },
    'build:before'() {
      if (process.env.NODE_ENV === 'production') throw new Error('The gallery only runs with nuxt dev');
    },
  },
});
