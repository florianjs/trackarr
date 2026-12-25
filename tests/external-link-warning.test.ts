import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  externalWarningHref,
  linkVerdict,
  type DescriptionPolicy,
  warningDestination,
} from '../shared/utils/descriptionPolicy';

const SITE = 'https://tracker.example.com';
const WARNING: DescriptionPolicy = {
  externalLinkMode: 'warn',
  blockExternalImages: true,
  trustedHosts: ['trusted.example'],
};

describe('external link warning', () => {
  it('keeps internal and trusted links direct while sending untrusted links to the warning route', () => {
    expect(linkVerdict('/forum', SITE, WARNING)).toEqual({ kind: 'ok', href: SITE + '/forum' });
    expect(linkVerdict('https://cdn.trusted.example/file', SITE, WARNING).kind).toBe('ok');
    expect(linkVerdict('https://outside.example/path', SITE, WARNING)).toEqual({
      kind: 'warn', href: 'https://outside.example/path', host: 'outside.example',
    });
  });

  it('encodes the destination in the fragment and validates it again on the warning page', () => {
    const href = 'https://outside.example/a%2Fb?step=100%25&query=a%26b#details';
    const warning = externalWarningHref(href);
    expect(warning.startsWith('/out#to=')).toBe(true);
    expect(warningDestination(warning.slice(4), SITE)?.href).toBe(href);
    expect(warningDestination('#to=%2Fforum', SITE)).toBeNull();
    expect(warningDestination('#to=https%3A%2F%2Fuser%3Apass%40outside.example', SITE)).toBeNull();
    expect(warningDestination('#to=javascript%3Aalert(1)', SITE)).toBeNull();
  });

  it('shows the warning locally and does not use a redirect endpoint', async () => {
    const page = await readFile(new URL('../app/pages/out.vue', import.meta.url), 'utf8');
    expect(page).toContain('warningDestination(window.location.hash, window.location.origin)');
    expect(page).toContain("policy.value?.externalLinkMode !== 'warn'");
    expect(page).not.toContain('preview=1');
    expect(page).toContain('referrerpolicy="no-referrer"');
    expect(page).not.toContain('navigateTo(destination');
    expect(page).not.toContain('$fetch(');
  });
});
