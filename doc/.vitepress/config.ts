import { defineConfig } from 'vitepress'
import { TRACKARR_DOCS, TRACKARR_REPOSITORY } from '../../shared/utils/integrationDocs'

const docsBase = new URL(TRACKARR_DOCS).pathname.replace(/\/+$/, '') + '/'

const adminPages = 'admin|roles|invitations|canary-signing|moderation|maintenance|warrant-canary|federation|appearance|media-player|plugins|staff-vpn|paid-registration|safeguards'

function section(text: string, pages: Record<string, string>, collapsed = false) {
  return {
    text,
    collapsed,
    items: Object.entries(pages).map(([path, text]) => ({
      text, link: path.startsWith('/') ? path : '/guide/' + path,
    })),
  }
}

export default defineConfig({
  title: 'Trackarr',
  description: 'Guides for running, managing and using a private BitTorrent tracker with Trackarr.',
  base: docsBase,
  appearance: { initialValue: 'dark' },
  ignoreDeadLinks: [/^http:\/\/localhost/],
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: docsBase + 'kraken.svg' }],
    ['link', { rel: 'preload', as: 'font', href: docsBase + 'fonts/space-grotesk.woff2', type: 'font/woff2', crossorigin: '' }],
  ],
  vite: {
    // Files imported from shared/ sit under the root tsconfig, which references
    // .nuxt: that folder does not exist when only the docs are installed.
    esbuild: { tsconfigRaw: '{}' },
    plugins: [(await import('@tailwindcss/vite')).default()],
  },
  themeConfig: {
    logo: '/kraken.svg',
    siteTitle: 'track<span class="brand-end">arr</span>',
    nav: [
      { text: 'Overview', link: '/' },
      { text: 'Guides', link: '/guides', activeMatch: `^/(guides|guide/(?!${adminPages}))` },
      { text: 'Administration', link: '/guide/admin', activeMatch: `^/guide/(${adminPages})` },
      { text: 'Reference', link: '/reference/api', activeMatch: '^/(reference|integrations)/' },
      { text: 'Support', items: [
        { text: 'Support Trackarr', link: '/support/trackarr' },
        { text: 'Professional support', link: '/support/professional' },
      ] },
    ],
    sidebar: [
      section('Start here', {
        '/guides': 'All guides',
        glossary: 'Glossary',
        'getting-started': 'Install Trackarr',
        'server-costs': 'Server size & costs',
        'test-your-server': 'Test your server',
        configuration: 'Configuration',
      }),
      section('Administration', {
        admin: 'Admin handbook',
        roles: 'Roles & permissions',
        invitations: 'Registration & invitations',
        moderation: 'Moderation & reports',
        maintenance: 'Routine checks',
        'warrant-canary': 'Warrant canary',
        'canary-signing': 'Sign & verify a canary',
        federation: 'Federation',
        appearance: 'Appearance',
        'media-player': 'Media player',
        plugins: 'Built-in plugins',
        'staff-vpn': 'Staff VPN access',
        'paid-registration': 'Paid registration',
        safeguards: 'Community safeguards',
      }),
      section('Members', {
        members: 'First download',
        seeding: 'Seeding & ratio',
        'two-factor': 'Account security',
        'upload-assistant': 'Upload assistant',
        'cross-seed': 'Cross-seed & recovery',
        posters: 'Posters',
        telegram: 'Telegram channel',
      }),
      section('Privacy & security', {
        security: 'Security overview',
        'threat-model': 'Threat model',
        'security-audits': 'Audits & tests',
        'zero-knowledge-auth': 'Password protection',
        'panic-mode': 'Panic mode',
        'remote-panic': 'Remote panic trigger',
        honeypots: 'Honeypots',
        'anti-cheat': 'Anti-cheat',
      }, true),
      section('Server operations', {
        monitoring: 'Monitoring',
        'backup-restore': 'Backup & restore',
        rollback: 'Roll back an update',
        'high-availability': 'High availability',
        'local-production': 'Local production',
        'load-testing': 'Load testing',
        'server-sizing': 'Benchmarks & sizing',
      }, true),
      section('Federation & preservation', {
        'federation-operations': 'Manage partners',
        'federation-release': 'Rollout & rollback',
        'federation-lab': 'Rehearsals & tests',
        preservation: 'Preserve complete files',
        'archive-storage': 'Private archives',
      }, true),
      section('Reference & help', {
        '/integrations/torznab': 'Torznab integration',
        '/integrations/rest': 'REST API integration',
        '/integrations/mcp': 'MCP integration',
        '/reference/api': 'API overview',
        '/reference/rest-v1': 'REST API v1 reference',
        '/integrations/rest-auth': 'API authentication',
        '/integrations/rest-cli': 'Upload CLI and OAuth',
        '/reference/env': 'Environment variables',
        troubleshooting: 'Troubleshooting',
        roadmap: 'Roadmap',
        '/support/trackarr': 'Support Trackarr',
        '/support/professional': 'Professional support',
      }),
    ],
    socialLinks: [
      { icon: 'github', link: TRACKARR_REPOSITORY },
      { icon: 'discord', link: 'https://discord.gg/pC5J6aPmsU' },
    ],
    footer: { message: 'Trackarr · MIT License' },
    search: { provider: 'local' },
    outline: { level: 2, label: 'On this page' },
  },
})
