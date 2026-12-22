import { describe, it, expect } from 'vitest';
import {
  adminRoleSchema,
  adminSettingsSchema,
  hexColorSchema,
  outboundUrlProblem,
  outboundUrlSchema,
} from '../../server/utils/schemas';

describe('outboundUrlProblem (payment chain APIs)', () => {
  it('accepts public https URLs', () => {
    for (const url of [
      'https://mempool.space/api',
      'https://api.mainnet-beta.solana.com',
      'https://node.somenano.com/proxy',
      'https://rpc.example.com:8443/v1?api-key=abc',
      'https://8.8.8.8/api',
      'https://[2606:4700:4700::1111]/',
    ]) {
      expect(outboundUrlProblem(url), url).toBeNull();
    }
  });

  it('refuses anything but https', () => {
    for (const url of ['http://mempool.space/api', 'ftp://example.com', 'file:///etc/passwd', 'javascript:alert(1)']) {
      expect(outboundUrlProblem(url), url).toMatch(/https/);
    }
    expect(outboundUrlProblem('not a url')).toMatch(/valid URL/);
  });

  it('refuses literal loopback, private and link-local addresses', () => {
    for (const url of [
      'https://127.0.0.1/',
      'https://127.1.2.3:8090/status',
      'https://10.0.0.5/',
      'https://172.16.0.1/',
      'https://172.31.255.255/',
      'https://192.168.1.10/',
      'https://169.254.169.254/latest/meta-data/',
      'https://100.64.0.1/',
      'https://0.0.0.0/',
      'https://[::1]/',
      'https://[::]/',
      'https://[fe80::1]/',
      'https://[fd00::1]/',
    ]) {
      expect(outboundUrlProblem(url), url).toMatch(/private, loopback or link-local/);
    }
  });

  it('is not fooled by other spellings of an address', () => {
    for (const url of [
      'https://2130706433/', // 127.0.0.1 as one number
      'https://0x7f.0.0.1/',
      'https://0177.0.0.1/',
      'https://127.1/',
      'https://[::ffff:127.0.0.1]/', // IPv4-mapped
      'https://[::ffff:a9fe:a9fe]/', // 169.254.169.254, mapped
      'https://[64:ff9b::7f00:1]/', // NAT64
    ]) {
      expect(outboundUrlProblem(url), url).toMatch(/private, loopback or link-local/);
    }
  });

  it('refuses internal host names', () => {
    for (const url of [
      'https://localhost/',
      'https://localhost.:8090/',
      'https://tracker:8090/internal',
      'https://redis/',
      'https://db.internal/',
      'https://nas.local/',
      'https://app.localhost/',
    ]) {
      expect(outboundUrlProblem(url), url).toMatch(/internal host name/);
    }
  });

  it('keeps public addresses next to the private ranges', () => {
    for (const url of ['https://172.32.0.1/', 'https://169.253.1.1/', 'https://11.0.0.1/', 'https://[2001:db8::1]/']) {
      expect(outboundUrlProblem(url), url).toBeNull();
    }
  });
});

describe('outboundUrlSchema', () => {
  it('accepts an empty value: the default URL is used', () => {
    expect(outboundUrlSchema.parse('')).toBe('');
    expect(outboundUrlSchema.parse('  ')).toBe('');
  });

  it('reports why a URL is refused', () => {
    const result = outboundUrlSchema.safeParse('http://tracker:8090');
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toMatch(/https/);
    expect(outboundUrlSchema.safeParse('https://mempool.space/api').success).toBe(true);
  });
});

describe('colours reaching a style attribute', () => {
  it('accepts #rrggbb only', () => {
    expect(hexColorSchema.safeParse('#1a2B3c').success).toBe(true);
    for (const value of [
      'red',
      '#fff',
      '#12345g',
      'rgb(0,0,0)',
      '#000000;position:fixed;inset:0',
      'red;background:url(//evil.example/x)',
      '',
    ]) {
      expect(hexColorSchema.safeParse(value).success, value).toBe(false);
    }
  });

  it('applies to the site name colour, which may also be cleared', () => {
    expect(adminSettingsSchema.safeParse({ siteNameColor: '#ff0000' }).success).toBe(true);
    expect(adminSettingsSchema.safeParse({ siteNameColor: '' }).success).toBe(true);
    expect(adminSettingsSchema.safeParse({ siteNameColor: null }).success).toBe(true);
    expect(adminSettingsSchema.safeParse({}).success).toBe(true);
    expect(adminSettingsSchema.safeParse({ siteNameColor: 'red;position:fixed;inset:0;z-index:9999' }).success).toBe(false);
  });

  it('applies to custom roles', () => {
    expect(adminRoleSchema.parse({ name: '  VIP ', color: '#00ff00' })).toEqual({ name: 'VIP', color: '#00ff00' });
    expect(adminRoleSchema.safeParse({ name: 'VIP', color: 'red;position:fixed' }).success).toBe(false);
    expect(adminRoleSchema.safeParse({ name: '', color: '#00ff00' }).success).toBe(false);
    expect(adminRoleSchema.safeParse({ name: 42 }).success).toBe(false);
    expect(adminRoleSchema.partial().parse({ canUploadWithoutModeration: true })).toEqual({
      canUploadWithoutModeration: true,
    });
  });
});
