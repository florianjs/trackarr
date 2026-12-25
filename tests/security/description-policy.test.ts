import { describe, it, expect } from 'vitest';
import {
  DEFAULT_DESCRIPTION_POLICY,
  DEFAULT_TRUSTED_HOSTS,
  DESCRIPTION_ATTRS,
  DESCRIPTION_TAGS,
  type DescriptionPolicy,
  descriptionPolicySchema,
  externalWarningHref,
  filterStyle,
  imageVerdict,
  isTrustedHost,
  linkHostLabel,
  linkVerdict,
  parseDescriptionPolicy,
  warningDestination,
} from '../../shared/utils/descriptionPolicy';
import { bbcodeToHtml } from '../../shared/utils/bbcode';
import { isPixhostUrl } from '../../server/utils/pixhost';

const SITE = 'https://tracker.example.com';
const OPEN: DescriptionPolicy = { externalLinkMode: 'direct', blockExternalImages: false, trustedHosts: [] };

describe('description markup', () => {
  it('has no tag that restyles the page, collects input or embeds content', () => {
    for (const tag of ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'svg', 'script']) {
      expect(DESCRIPTION_TAGS).not.toContain(tag);
    }
  });

  it('has no attribute that reuses the page styles or runs code', () => {
    for (const attr of ['class', 'id', 'name', 'action', 'formaction', 'srcset', 'onerror', 'onclick']) {
      expect(DESCRIPTION_ATTRS).not.toContain(attr);
    }
  });
});

describe('inline styles', () => {
  it('keeps what BBCode produces', () => {
    expect(filterStyle('text-align:center')).toBe('text-align:center');
    expect(filterStyle('font-size:1.375em')).toBe('font-size:1.375em');
    expect(filterStyle('color:#ff0000')).toBe('color:#ff0000');
    expect(filterStyle('color: red; text-align: right')).toBe('color:red;text-align:right');
  });

  it('keeps every style the BBCode renderer emits', () => {
    const html = bbcodeToHtml('[center][size=7][color=#abc]x[/color][/size][/center][right]y[/right]');
    const styles = [...html.matchAll(/style="([^"]*)"/g)].map((m) => m[1]!);
    expect(styles.length).toBe(4);
    for (const style of styles) expect(filterStyle(style)).toBe(style);
  });

  it('drops overlays, hidden content and anything loading a URL', () => {
    expect(filterStyle('position:fixed;top:0;left:0;right:0;z-index:99999;background:#b00')).toBe('');
    expect(filterStyle('display:none')).toBe('');
    expect(filterStyle('background:url(https://evil.example/x)')).toBe('');
    expect(filterStyle('color:red;position:fixed')).toBe('color:red');
    expect(filterStyle('font-size:900em')).toBe('');
    expect(filterStyle('color:expression(alert(1))')).toBe('');
    expect(filterStyle('color:red !important; width:100vw')).toBe('');
  });
});

describe('images', () => {
  it('refuses our own pages and API as image sources, whatever the policy', () => {
    // Each of these would be requested by every viewer, with their session
    for (const src of ['/.env', '/api/health?i=1', `${SITE}/wp-login.php`, '//tracker.example.com/api/auth/logout', '/uploads/../api/health', 'x', '']) {
      expect(imageVerdict(src, SITE, OPEN)).toEqual({ kind: 'invalid' });
    }
  });

  it('allows uploaded files of our own origin', () => {
    expect(imageVerdict('/uploads/avatar-1.png', SITE)).toEqual({ kind: 'ok', href: `${SITE}/uploads/avatar-1.png` });
  });

  it('refuses schemes other than http and https', () => {
    expect(imageVerdict('data:image/svg+xml,<svg/>', SITE, OPEN)).toEqual({ kind: 'invalid' });
    expect(imageVerdict('javascript:alert(1)', SITE, OPEN)).toEqual({ kind: 'invalid' });
  });

  it('blocks other hosts by default, outside the trusted ones', () => {
    expect(imageVerdict('https://img.example.net/poster.jpg', SITE)).toEqual({
      kind: 'external',
      href: 'https://img.example.net/poster.jpg',
      host: 'img.example.net',
    });
    expect(imageVerdict('https://t12.pixhost.to/thumbs/1/a.png', SITE).kind).toBe('ok');
  });

  it('allows other hosts when the admin turned the block off or trusts them', () => {
    expect(imageVerdict('https://img.example.net/poster.jpg', SITE, OPEN).kind).toBe('ok');
    const trusting = { ...DEFAULT_DESCRIPTION_POLICY, trustedHosts: ['example.net'] };
    expect(imageVerdict('https://img.example.net/poster.jpg', SITE, trusting).kind).toBe('ok');
    // Blocking images does not depend on the links setting
    expect(imageVerdict('https://img.example.net/p.jpg', SITE, { ...OPEN, blockExternalImages: true }).kind).toBe('external');
  });
});

describe('links', () => {
  it('always allows links inside the site', () => {
    expect(linkVerdict('/torrents/abc', SITE)).toEqual({ kind: 'ok', href: `${SITE}/torrents/abc` });
  });

  it('refuses script and data links', () => {
    for (const href of ['javascript:alert(1)', 'data:text/html,<script>1</script>', ' JaVaScRiPt:alert(1)', 'https://user:password@example.org/']) {
      expect(linkVerdict(href, SITE, OPEN)).toEqual({ kind: 'invalid' });
    }
  });

  it('blocks links to other sites by default', () => {
    expect(linkVerdict('https://evil.example/login', SITE)).toEqual({
      kind: 'external',
      href: 'https://evil.example/login',
      host: 'evil.example',
    });
  });

  it('keeps the links the upload assistant writes (screenshot pages)', () => {
    expect(linkVerdict('https://pixhost.to/show/123/a.png', SITE).kind).toBe('ok');
  });

  it('allows them when the admin chooses direct opening', () => {
    expect(linkVerdict('https://example.org/a?b=1', SITE, OPEN)).toEqual({ kind: 'ok', href: 'https://example.org/a?b=1' });
    expect(linkVerdict('https://example.org/', SITE, { ...OPEN, blockExternalImages: true }).kind).toBe('ok');
  });

  it('warns through a fragment-only local route before opening an external site', () => {
    const policy: DescriptionPolicy = { ...OPEN, externalLinkMode: 'warn' };
    const verdict = linkVerdict('https://example.org/a?b=1', SITE, policy);
    expect(verdict).toEqual({ kind: 'warn', href: 'https://example.org/a?b=1', host: 'example.org' });
    expect(externalWarningHref('https://example.org/a?b=1')).toBe('/out#to=https%3A%2F%2Fexample.org%2Fa%3Fb%3D1');
    expect(warningDestination(externalWarningHref('https://example.org/a?b=1').slice(4), SITE)?.href).toBe('https://example.org/a?b=1');
    expect(warningDestination('#to=https%3A%2F%2Fuser%3Apassword%40example.org', SITE)).toBeNull();
    expect(warningDestination('#to=%2Ftorrents%2Fabc', SITE)).toBeNull();
  });
});

describe('trusted hosts', () => {
  it('match the host and its subdomains only', () => {
    expect(isTrustedHost('pixhost.to', ['pixhost.to'])).toBe(true);
    expect(isTrustedHost('IMG1.Pixhost.to', ['pixhost.to'])).toBe(true);
    expect(isTrustedHost('evilpixhost.to', ['pixhost.to'])).toBe(false);
    expect(isTrustedHost('pixhost.to.evil.example', ['pixhost.to'])).toBe(false);
    expect(isTrustedHost('pixhost.to', [])).toBe(false);
  });

  it('cover by default every host the Pixhost relay accepts', () => {
    for (const url of ['https://pixhost.to/show/1/a.png', 'https://img5.pixhost.to/images/1/a.png', 'https://t5.pixhost.cc/thumbs/1/a.png', 'https://pixho.st/a']) {
      expect(isPixhostUrl(url)).toBe(true);
      expect(isTrustedHost(new URL(url).hostname, DEFAULT_TRUSTED_HOSTS)).toBe(true);
    }
  });
});

describe('stored policy', () => {
  it('blocks by default', () => {
    expect(DEFAULT_DESCRIPTION_POLICY.externalLinkMode).toBe('block');
    expect(DEFAULT_DESCRIPTION_POLICY.blockExternalImages).toBe(true);
    expect(parseDescriptionPolicy(null)).toEqual(DEFAULT_DESCRIPTION_POLICY);
    expect(parseDescriptionPolicy('not json')).toEqual(DEFAULT_DESCRIPTION_POLICY);
    expect(parseDescriptionPolicy('{"blockExternalLinks":"no"}')).toEqual(DEFAULT_DESCRIPTION_POLICY);
  });

  it('reads back what an admin saved', () => {
    const saved = { externalLinkMode: 'warn', blockExternalImages: true, trustedHosts: ['imgur.com'] };
    expect(parseDescriptionPolicy(JSON.stringify(saved))).toEqual({ ...saved, blockExternalLinks: true });
    expect(parseDescriptionPolicy(JSON.stringify({ blockExternalLinks: false, blockExternalImages: true, trustedHosts: ['imgur.com'] }))).toEqual({
      externalLinkMode: 'direct', blockExternalLinks: false, blockExternalImages: true, trustedHosts: ['imgur.com'],
    });
  });

  it('keeps links closed for pages opened before the update and for an older server', () => {
    // Both only read blockExternalLinks. Without it, a page left open makes every link clickable
    expect(DEFAULT_DESCRIPTION_POLICY.blockExternalLinks).toBe(true);
    for (const [externalLinkMode, blocked] of [['block', true], ['warn', true], ['direct', false]] as const) {
      const input = { externalLinkMode, blockExternalImages: true, trustedHosts: [] };
      expect(descriptionPolicySchema.parse(input).blockExternalLinks, externalLinkMode).toBe(blocked);
      // The new setting decides when both are sent
      expect(descriptionPolicySchema.parse({ ...input, blockExternalLinks: !blocked })).toMatchObject({ externalLinkMode, blockExternalLinks: blocked });
    }
  });

  it('normalizes hosts and refuses what is not a host name', () => {
    const ok = descriptionPolicySchema.parse({
      blockExternalLinks: true,
      blockExternalImages: true,
      trustedHosts: [' Imgur.com ', 'imgur.com', 'image.tmdb.org'],
    });
    expect(ok.trustedHosts).toEqual(['imgur.com', 'image.tmdb.org']);
    for (const host of ['https://imgur.com', 'imgur.com/path', '*.imgur.com', 'localhost', 'com', '10.0.0.1', '']) {
      expect(
        descriptionPolicySchema.safeParse({ blockExternalLinks: true, blockExternalImages: true, trustedHosts: [host] }).success,
        host
      ).toBe(false);
    }
  });
});

describe('real host of a link', () => {
  it('is shown unless the text is the address itself', () => {
    const label = (text: string, href: string, policy = OPEN) => linkHostLabel(text, href, SITE, policy);
    expect(label(`${SITE}/login`, 'https://evil.test/login')).toBe('evil.test');
    expect(label('https://evil.test.', 'https://evil.test/')).toBe('evil.test');
    expect(label('https://\u0430pple.com', 'https://xn--pple-43d.com/')).toBe('xn--pple-43d.com');
    expect(label('', 'https://evil.test:8080/')).toBe('evil.test:8080');
    expect(label('https://evil.test', 'https://evil.test/')).toBeNull();
    expect(label('My profile', `${SITE}/users/1`)).toBeNull();
    expect(label('shot', 'https://pixhost.to/show/1', { ...OPEN, trustedHosts: ['pixhost.to'] })).toBeNull();
    expect(label('shot', 'https://pixhost.to.evil.test/', { ...OPEN, trustedHosts: ['pixhost.to'] })).toBe('pixhost.to.evil.test');
  });
});
