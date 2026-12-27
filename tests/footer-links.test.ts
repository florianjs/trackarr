import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import {
  DEFAULT_FOOTER_ICON_SIZE,
  DEFAULT_FOOTER_LINKS,
  FOOTER_ICONS,
  MAX_FOOTER_ICON_SIZE,
  MAX_FOOTER_LINKS,
  MIN_FOOTER_ICON_SIZE,
  parseFooterIconSize,
  parseFooterLinks,
  refreshExpiredInvites,
} from '../shared/utils/footerLinks';

const require = createRequire(import.meta.url);
const phosphor = require('@iconify-json/ph/icons.json') as {
  icons: Record<string, unknown>;
  aliases?: Record<string, unknown>;
};

describe('parseFooterLinks', () => {
  it('accepts the defaults', () => {
    expect(parseFooterLinks(DEFAULT_FOOTER_LINKS)).toEqual(DEFAULT_FOOTER_LINKS);
  });

  it('accepts an empty list (no links)', () => {
    expect(parseFooterLinks([])).toEqual([]);
  });

  it('trims labels and urls, allows mailto', () => {
    expect(parseFooterLinks([{ icon: 'ph:envelope', label: ' Contact ', url: ' mailto:admin@example.com ' }])).toEqual([
      { icon: 'ph:envelope', label: 'Contact', url: 'mailto:admin@example.com' },
    ]);
  });

  it('rejects dangerous urls and unknown icons', () => {
    expect(parseFooterLinks([{ icon: 'ph:globe', label: 'x', url: 'javascript:alert(1)' }])).toBeNull();
    expect(parseFooterLinks([{ icon: 'ph:globe', label: 'x', url: 'data:text/html,hi' }])).toBeNull();
    expect(parseFooterLinks([{ icon: 'mdi:evil', label: 'x', url: 'https://a.b' }])).toBeNull();
    expect(parseFooterLinks([{ icon: 'ph:globe', label: '', url: 'https://a.b' }])).toBeNull();
  });

  it('rejects non-arrays and too many links', () => {
    expect(parseFooterLinks('nope')).toBeNull();
    const many = Array.from({ length: MAX_FOOTER_LINKS + 1 }, () => DEFAULT_FOOTER_LINKS[0]);
    expect(parseFooterLinks(many)).toBeNull();
  });

  it('accepts the social media icons (Instagram, Pinterest and more)', () => {
    const links = [
      'ph:instagram-logo',
      'ph:facebook-logo',
      'ph:pinterest-logo',
      'ph:tiktok-logo',
      'ph:linkedin-logo',
      'ph:threads-logo',
      'ph:whatsapp-logo',
      'ph:snapchat-logo',
    ].map((icon, index) => ({ icon, label: `Social ${index}`, url: 'https://example.com' }));
    expect(parseFooterLinks(links)).toEqual(links);
  });

  it('offers only icons bundled locally with @iconify-json/ph', () => {
    const missing = FOOTER_ICONS.filter((icon) => {
      const name = icon.replace(/^ph:/, '');
      return !(name in phosphor.icons) && !(name in (phosphor.aliases ?? {}));
    });
    expect(missing).toEqual([]);
  });
});

describe('refreshExpiredInvites', () => {
  const current = DEFAULT_FOOTER_LINKS.find((link) => link.icon === 'ph:discord-logo')!.url;

  it('replaces the expired default invites with the current one', () => {
    const stored = [
      { icon: 'ph:discord-logo', label: 'Discord', url: 'https://discord.gg/bbbkCPkdRk' },
      { icon: 'ph:link', label: 'Chat', url: 'https://discord.gg/GRFu35djvz' },
    ];
    expect(refreshExpiredInvites(stored)).toEqual([
      { icon: 'ph:discord-logo', label: 'Discord', url: current },
      { icon: 'ph:link', label: 'Chat', url: current },
    ]);
  });

  it('leaves every other link alone, another Discord invite included', () => {
    const stored = [
      { icon: 'ph:globe', label: 'Website', url: 'https://example.com/' },
      { icon: 'ph:discord-logo', label: 'Our Discord', url: 'https://discord.gg/abcDEF123' },
    ];
    expect(refreshExpiredInvites(stored)).toEqual(stored);
    expect(refreshExpiredInvites([])).toEqual([]);
  });

  it('does not change the stored list in place', () => {
    const stored = [{ icon: 'ph:discord-logo', label: 'Discord', url: 'https://discord.gg/bbbkCPkdRk' }];
    refreshExpiredInvites(stored);
    expect(stored[0]!.url).toBe('https://discord.gg/bbbkCPkdRk');
  });
});

describe('parseFooterIconSize', () => {
  it('accepts whole pixel sizes inside the range', () => {
    expect(parseFooterIconSize(DEFAULT_FOOTER_ICON_SIZE)).toBe(DEFAULT_FOOTER_ICON_SIZE);
    expect(parseFooterIconSize(MIN_FOOTER_ICON_SIZE)).toBe(MIN_FOOTER_ICON_SIZE);
    expect(parseFooterIconSize(MAX_FOOTER_ICON_SIZE)).toBe(MAX_FOOTER_ICON_SIZE);
  });

  it('accepts the numeric string stored in the settings table', () => {
    expect(parseFooterIconSize('24')).toBe(24);
    expect(parseFooterIconSize(' 20 ')).toBe(20);
  });

  it('rejects out-of-range, fractional and non-numeric values', () => {
    expect(parseFooterIconSize(MIN_FOOTER_ICON_SIZE - 1)).toBeNull();
    expect(parseFooterIconSize(MAX_FOOTER_ICON_SIZE + 1)).toBeNull();
    expect(parseFooterIconSize(18.5)).toBeNull();
    expect(parseFooterIconSize('abc')).toBeNull();
    expect(parseFooterIconSize('')).toBeNull();
    expect(parseFooterIconSize(null)).toBeNull();
    expect(parseFooterIconSize(undefined)).toBeNull();
    expect(parseFooterIconSize(true)).toBeNull();
  });
});
