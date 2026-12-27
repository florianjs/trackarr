import { beforeEach, describe, expect, it, vi } from 'vitest';

const redis = vi.hoisted(() => ({ eval: vi.fn() }));
vi.mock('../server/redis/client', () => ({ redis }));

const event = { node: { req: { socket: { remoteAddress: '203.0.113.7' } } } } as never;
const settings = { requestLimit: 2, windowSeconds: 60 };

describe('MCP quota', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('createError', (fields: object) => Object.assign(new Error('refused'), fields));
    vi.stubGlobal('setHeader', vi.fn());
  });

  it('keeps each account in an independent fixed window', async () => {
    const { __mcpQuota } = await import('../server/utils/mcpQuota');
    expect(__mcpQuota.quotaKey('one', 60, 60_123)).toContain(':one');
    expect(__mcpQuota.quotaKey('two', 60, 60_123)).not.toBe(__mcpQuota.quotaKey('one', 60, 60_123));
    expect(__mcpQuota.quotaKey('one', 60, 60_123)).not.toBe(__mcpQuota.quotaKey('one', 60, 120_001));
  });

  it('accepts the final request in a window and returns its remaining budget', async () => {
    redis.eval.mockResolvedValue([1, 0, 22]);
    const { __mcpQuota, consumeMcpQuota } = await import('../server/utils/mcpQuota');
    await expect(consumeMcpQuota(event, 'member', settings, 98_200)).resolves.toBe(0);
    expect(redis.eval).toHaveBeenCalledWith(expect.any(String), 1, expect.stringContaining('mcp:tool:'), '2', '22');
    expect(__mcpQuota.quotaScript).toContain('if count == 1 then redis.call');
  });

  it('returns a retry delay when the account quota is exhausted', async () => {
    redis.eval.mockResolvedValue([0, 0, 17]);
    const { consumeMcpQuota } = await import('../server/utils/mcpQuota');
    await expect(consumeMcpQuota(event, 'member', settings)).rejects.toMatchObject({ statusCode: 429 });
    expect(setHeader).toHaveBeenCalledWith(event, 'Retry-After', 17);
  });

  it('fails closed when the shared counter is unreachable', async () => {
    redis.eval.mockRejectedValue(new Error('offline'));
    const { consumeMcpQuota } = await import('../server/utils/mcpQuota');
    await expect(consumeMcpQuota(event, 'member', settings)).rejects.toMatchObject({ statusCode: 503 });
  });

  it('charges writes to an independent ceiling without replacing the total budget', async () => {
    redis.eval.mockResolvedValueOnce([1, 1, 22]).mockResolvedValueOnce([0, 0, 22]);
    const { consumeMcpQuota } = await import('../server/utils/mcpQuota');
    await expect(consumeMcpQuota(event, 'member', settings, 98_200)).resolves.toBe(1);
    await expect(consumeMcpQuota(event, 'member', { ...settings, requestLimit: 1 }, 98_200, 'write'))
      .rejects.toMatchObject({ statusCode: 429 });
    expect(redis.eval).toHaveBeenNthCalledWith(1, expect.any(String), 1, 'mcp:tool:60:1:member', '2', '22');
    expect(redis.eval).toHaveBeenNthCalledWith(2, expect.any(String), 1, 'mcp:write:60:1:member', '1', '22');
  });
});
