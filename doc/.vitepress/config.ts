import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Trackarr',
  description: 'A modern, high-performance private BitTorrent tracker',

  base: '/trackarr/',

  ignoreDeadLinks: [/^http:\/\/localhost/],

  head: [
    ['link', { rel: 'icon', type: 'image/png', href: '/trackarr/favicon.png' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
    [
      'link',
      { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
    ],
    [
      'link',
      {
        href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap',
        rel: 'stylesheet',
      },
    ],
  ],

  vite: {
    plugins: [
      // @ts-ignore
      (await import('@tailwindcss/vite')).default(),
    ],
  },

  themeConfig: {
    logo: '/logo.webp',

    nav: [
      { text: 'Guide', link: '/guide/getting-started' },
      { text: 'Integrations', link: '/integrations/torznab' },
      { text: 'Reference', link: '/reference/api' },
      { text: 'Support', link: '/support/professional' },
    ],

    sidebar: {
      '/guide/': [
        {
          text: 'Introduction',
          items: [
            { text: 'Getting Started', link: '/guide/getting-started' },
            { text: 'Server Size & Costs', link: '/guide/server-costs' },
            { text: 'Configuration', link: '/guide/configuration' },
            { text: 'Appearance', link: '/guide/appearance' },
            { text: 'Paid Registration', link: '/guide/paid-registration' },
            { text: 'Upload Assistant', link: '/guide/upload-assistant' },
            { text: 'Cross-seed & recovery', link: '/guide/cross-seed' },
            { text: 'Catalogue federation', link: '/guide/federation' },
            { text: 'Federation rollout and rollback', link: '/guide/federation-release' },
            { text: 'Preserving complete files', link: '/guide/preservation' },
            { text: 'Posters', link: '/guide/posters' },
            { text: 'Monitoring', link: '/guide/monitoring' },
            { text: 'Benchmarks & Sizing History', link: '/guide/server-sizing' },
            { text: 'Backup & Restore', link: '/guide/backup-restore' },
            { text: 'Private archive pilot', link: '/guide/archive-storage' },
            { text: 'Rolling Back', link: '/guide/rollback' },
            { text: 'High Availability', link: '/guide/high-availability' },
            { text: 'Local Production', link: '/guide/local-production' },
            { text: 'Roadmap', link: '/guide/roadmap' },
          ],
        },
        {
          text: 'Security',
          items: [
            { text: 'Overview', link: '/guide/security' },
            { text: 'Threat Model', link: '/guide/threat-model' },
            { text: 'Audits & Tests', link: '/guide/security-audits' },
            { text: 'Zero-Knowledge Auth', link: '/guide/zero-knowledge-auth' },
            { text: 'Two-Factor Auth', link: '/guide/two-factor' },
            { text: 'Panic Mode', link: '/guide/panic-mode' },
            { text: 'Remote Panic Trigger', link: '/guide/remote-panic' },
            { text: 'Warrant Canary', link: '/guide/warrant-canary' },
            { text: 'Honeypots', link: '/guide/honeypots' },
            { text: 'Anti-Cheat', link: '/guide/anti-cheat' },
            { text: 'Community Safeguards', link: '/guide/safeguards' },
          ],
        },
        {
          text: 'Help',
          items: [
            { text: 'Troubleshooting', link: '/guide/troubleshooting' },
            { text: 'Load Testing', link: '/guide/load-testing' },
          ],
        },
      ],
      '/integrations/': [
        {
          text: 'Integrations',
          items: [{ text: 'Torznab API', link: '/integrations/torznab' }],
        },
      ],
      '/reference/': [
        {
          text: 'Reference',
          items: [
            { text: 'API', link: '/reference/api' },
            { text: 'Environment Variables', link: '/reference/env' },
          ],
        },
      ],
      '/support/': [
        {
          text: 'Support',
          items: [
            { text: 'Professional Services', link: '/support/professional' },
            { text: 'Troubleshooting', link: '/guide/troubleshooting' },
          ],
        },
      ],
    },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/florianjs/trackarr' },
      { icon: 'discord', link: 'https://discord.gg/GRFu35djvz' },
    ],

    footer: {
      message: 'Released under the MIT License.',
      copyright: '2025-present Trackarr',
    },

    search: {
      provider: 'local',
    },

    outline: {
      level: [2, 3],
      label: 'On this page',
    },
  },
});
