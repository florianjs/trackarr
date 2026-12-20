import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../server/redis/client', () => ({ redis: {} }));
const errors: unknown[][] = [];
vi.mock('../../server/utils/logger', () => ({
  securityLogger: { warn() {}, error: (...args: unknown[]) => errors.push(args) },
}));

const { sendToWebhook, SecurityAlertType, WEBHOOK_TIMEOUT_MS } = await import('../../server/utils/alerts');

const alert = {
  type: SecurityAlertType.HONEYPOT_TRIGGERED,
  severity: 'medium' as const,
  title: 'Trap path requested',
  description: 'A scanner asked for /wp-admin',
  timestamp: '2026-12-20T10:00:00.000Z',
};

describe('sendToWebhook', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    errors.length = 0;
  });

  it('gives the endpoint a bounded time to answer', async () => {
    let init: RequestInit | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, options: RequestInit) => {
        init = options;
        return new Response('ok');
      })
    );
    await sendToWebhook('https://hooks.example.com/alert', alert);
    expect(WEBHOOK_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.signal?.aborted).toBe(false);
    expect(errors).toHaveLength(0);
  });

  it('logs and returns when the endpoint never answers', async () => {
    // What fetch does once its signal fires
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      })
    );
    await expect(sendToWebhook('https://hooks.example.com/alert', alert)).resolves.toBeUndefined();
    expect(errors).toHaveLength(1);
    expect(errors[0]?.[1]).toBe('Error sending security alert to webhook');
  });

  it('logs an answer that is not a success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 500 })));
    await sendToWebhook('https://hooks.example.com/alert', alert);
    expect(errors[0]?.[1]).toBe('Failed to send security alert to webhook');
  });
});
