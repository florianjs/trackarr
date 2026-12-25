import pkg from './package.json';

// One translation file per area, in i18n/locales/<code>/ (issue #43)
const LOCALE_FILES = ['app.json', 'shop.json', 'messages.json', 'shoutbox.json', 'integrations.json', 'appearance.json', 'payments.json', 'assistant.json', 'safeguards.json', 'updates.json', 'twofactor.json', 'remotepanic.json', 'canary.json', 'federation.json', 'hints.json', 'succession.json', 'watchlist.json', 'replies.json', 'mentions.json', 'telegram.json', 'profilePrivacy.json', 'quests.json'];

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },

  modules: [
    '@pinia/nuxt',
    '@nuxtjs/tailwindcss',
    '@nuxt/icon',
    'nuxt-auth-utils',
    '@nuxtjs/i18n',
  ],

  // Translations live in i18n/locales/<code>/*.json, one file per area so
  // features can add strings without conflicting (issue #43)
  i18n: {
    strategy: 'no_prefix',
    defaultLocale: 'en',
    locales: [
      { code: 'en', language: 'en-US', name: 'English' },
      { code: 'fr', language: 'fr-FR', name: 'Français' },
      { code: 'es', language: 'es-ES', name: 'Español' },
      { code: 'de', language: 'de-DE', name: 'Deutsch' },
      { code: 'it', language: 'it-IT', name: 'Italiano' },
      { code: 'zh', language: 'zh-CN', name: '简体中文' },
      { code: 'ja', language: 'ja-JP', name: '日本語' },
      { code: 'ru', language: 'ru-RU', name: 'Русский' },
      // Right to left: <html dir> follows the locale (app/app.vue, issue #167)
      { code: 'ar', language: 'ar', name: 'العربية', dir: 'rtl' as const },
    ].map((l) => ({ ...l, files: LOCALE_FILES.map((f) => `${l.code}/${f}`) })),
    // English unless the user picks another language (stored in a cookie by
    // app/plugins/locale-cookie.ts); the browser language is not used
    detectBrowserLanguage: false,
  },

  icon: {
    // Icons named in the components are built into the pages: no request for
    // them. The few chosen at run time (site logo, footer links) come from
    // this server, from the Phosphor collection installed with the app
    // (@iconify-json/ph). The server used to fetch them from the public
    // Iconify API while running: nothing is asked from it anymore
    provider: 'server',
    clientBundle: { scan: true, sizeLimitKb: 512 },
    serverBundle: 'local',
    fallbackToApi: false,
  },

  typescript: {
    strict: true,
    typeCheck: false, // Set to true in CI with vue-tsc installed
  },

  tailwindcss: {
    cssPath: '~/assets/css/main.css',
    configPath: 'tailwind.config.ts',
  },

  runtimeConfig: {
    // No connection strings here: anything in runtimeConfig is inlined into
    // the build output, so the image would carry the passwords. The server
    // reads DATABASE_URL / REDIS_URL from the environment at runtime.
    // Sealed session cookies are stateless: bound their lifetime so a stolen
    // or stale cookie does not stay valid forever.
    // The cookie is sealed with a key derived from appSecret, set at runtime
    // through NUXT_APP_SECRET
    session: {
      maxAge: 60 * 60 * 24 * 7,
      cookie: {
        sameSite: 'lax',
        // Override at runtime with NUXT_SESSION_COOKIE_SECURE=false only when
        // serving a production build over plain HTTP (local testing)
        secure: process.env.NODE_ENV === 'production',
      },
    },
    public: {
      appVersion: pkg.version,
      trackerHttpUrl:
        process.env.TRACKER_HTTP_URL || 'http://localhost:8080/announce',
    },
  },

  app: {
    head: {
      title: 'Trackarr',
      meta: [
        { name: 'description', content: 'High-performance BitTorrent tracker' },
      ],
    },
  },

  build: {
    transpile: ['chart.js', 'vue-chartjs'],
  },

  vite: {
    // ffmpeg.wasm starts its worker from new URL('./worker.js', import.meta.url):
    // pre-bundling would break that path
    optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'] },
  },

  nitro: {
    // Source strings for the admin text editor (server/utils/localeSource.ts)
    serverAssets: [{ baseName: 'locales', dir: '../i18n/locales' }],
  },
});
