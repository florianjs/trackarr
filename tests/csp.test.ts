import { describe, it, expect } from 'vitest';
import { addScriptNonce, buildCsp, createCspNonce } from '../server/utils/csp';

const scriptSrc = (csp: string) => csp.split('; ').find((d) => d.startsWith('script-src'));

describe('buildCsp', () => {
  it('allows inline scripts only through the nonce in production', () => {
    expect(scriptSrc(buildCsp(undefined, false))).toBe("script-src 'self' 'wasm-unsafe-eval'");
    expect(scriptSrc(buildCsp('abc', false))).toBe("script-src 'self' 'wasm-unsafe-eval' 'nonce-abc'");
    expect(buildCsp('abc', false)).not.toContain("'unsafe-eval'");
  });

  it('keeps unsafe-inline in development for Vite', () => {
    expect(scriptSrc(buildCsp(undefined, true))).toContain("'unsafe-inline'");
  });

  it('only forces HTTPS for assets in production', () => {
    expect(buildCsp(undefined, true)).not.toContain('upgrade-insecure-requests');
    expect(buildCsp(undefined, true)).toContain('ws://127.0.0.1:9777/__ws');
    expect(buildCsp(undefined, false)).not.toContain('ws://');
    expect(buildCsp(undefined, false)).toContain('upgrade-insecure-requests');
    expect(buildCsp('abc', false)).toContain('upgrade-insecure-requests');
  });
});

describe('createCspNonce', () => {
  it('is random and header safe', () => {
    const a = createCspNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(createCspNonce()).not.toBe(a);
  });
});

describe('addScriptNonce', () => {
  it('adds the nonce to every script tag', () => {
    const html =
      '<script type="importmap">{}</script><link rel="modulepreload" href="/a.js">' +
      '<SCRIPT src="/b.js"></SCRIPT><noscript>x</noscript>';
    expect(addScriptNonce(html, 'n1')).toBe(
      '<script nonce="n1" type="importmap">{}</script><link rel="modulepreload" href="/a.js">' +
        '<script nonce="n1" src="/b.js"></SCRIPT><noscript>x</noscript>'
    );
  });
});
