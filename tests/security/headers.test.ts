import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../server/utils/rateLimit', () => ({
  getClientIP: () => '127.0.0.1',
  isNetworkRequest: () => true,
  isBlacklisted: () => false,
  detectDDoS: vi.fn(),
}));
vi.mock('../../server/utils/bannedIps', () => ({ getIpBan: () => undefined }));
vi.mock('../../server/utils/alerts', () => ({}));
vi.mock('../../server/utils/adminAuth', () => ({}));
vi.mock('../../server/db', () => ({}));

async function headersFor(path: string) {
  const headers: Record<string, string> = {};
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubGlobal('defineEventHandler', handler => handler);
  vi.stubGlobal('setHeader', (_: unknown, key: string, value: string) => { headers[key] = value; });
  vi.stubGlobal('getHeader', () => undefined);
  vi.stubGlobal('getQuery', () => ({}));
  vi.stubGlobal('getUserSession', () => ({}));
  const { default: middleware } = await import('../../server/middleware/security');
  await middleware({ path, method: 'GET' } as never);
  return headers;
}

describe('security middleware', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([
    '/', '/admin', '/api/auth/passkey', '/api/auth/api-key', '/api/_auth/session',
    '/api/dashboard', '/api/torrents/example/download', '/api/torznab/api', '/api/rss/latest',
  ])('prevents storage of dynamic responses on %s', async path => {
    expect(await headersFor(path)).toMatchObject({ 'Cache-Control': 'private, no-store' });
  });

  it('leaves hashed assets cacheable', async () => {
    expect(await headersFor('/_nuxt/app.js')).not.toHaveProperty('Cache-Control');
  });

  it('sends the production browser protections', async () => {
    const headers = await headersFor('/');
    expect(headers).toMatchObject({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'X-XSS-Protection': '1; mode=block',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'X-DNS-Prefetch-Control': 'off',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
    });
    const policy = headers['Content-Security-Policy'];
    for (const directive of [
      "default-src 'self'", "script-src 'self'", "frame-ancestors 'none'",
      "form-action 'self'", "base-uri 'self'", 'upgrade-insecure-requests',
    ]) expect(policy).toContain(directive);
  });

  it('lets only our own pages frame the editor canvas, and no other page', async () => {
    const canvas = await headersFor('/admin/canvas?x=1');
    expect(canvas['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(canvas['Content-Security-Policy']).toContain("frame-ancestors 'self'");
    for (const path of ['/admin/editor', '/admin/canvas/x', '/?to=/admin/canvas']) {
      const headers = await headersFor(path);
      expect(headers['X-Frame-Options']).toBe('DENY');
      expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'none'");
    }
  });
});
