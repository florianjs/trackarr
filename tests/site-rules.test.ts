import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasRichText } from '../shared/utils/richText';

const mocks = vi.hoisted(() => ({ rules: vi.fn(), auth: vi.fn() }));
vi.mock('../server/utils/settings', () => ({ getSiteRules: mocks.rules }));
vi.mock('../server/utils/adminAuth', () => ({ requireAuthSession: mocks.auth }));

async function read() {
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
  vi.stubGlobal('setHeader', vi.fn());
  const { default: handler } = await import('../server/api/rules.get');
  return (handler as unknown as (event: object) => Promise<{ html: string | null }>)({});
}

describe('site rules', () => {
  beforeEach(() => {
    mocks.rules.mockReset().mockResolvedValue('<p>Seed 72 hours</p>');
    mocks.auth.mockReset().mockResolvedValue({ user: { id: 'member' } });
  });

  it('treats an emptied editor as no rules', () => {
    for (const html of ['', null, undefined, '<p></p>', '<p> <br></p>', '<p>&nbsp;</p>']) expect(hasRichText(html)).toBe(false);
    expect(hasRichText('<p>Be kind</p>')).toBe(true);
  });

  it('gives members the rules without active content', async () => {
    mocks.rules.mockResolvedValue('<h2>Upload</h2><p onclick="x()">Seed<script>alert(1)</script></p>');
    expect(await read()).toEqual({ html: '<h2>Upload</h2><p>Seed</p>' });
  });

  it('returns null when nothing visible is left', async () => {
    mocks.rules.mockResolvedValue('<p></p><script>alert(1)</script>');
    expect(await read()).toEqual({ html: null });
  });

  it('refuses visitors before reading the rules', async () => {
    mocks.auth.mockRejectedValue(new Error('401'));
    await expect(read()).rejects.toThrow('401');
    expect(mocks.rules).not.toHaveBeenCalled();
  });
});
