import type { H3Event } from 'h3';
import { redis } from '../redis/client';
import type { McpSettings } from '../../shared/utils/mcp';

const quotaScript = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
local ttl = redis.call('TTL', KEYS[1])
if count > tonumber(ARGV[1]) then return { 0, 0, ttl } end
return { 1, tonumber(ARGV[1]) - count, ttl }
`;

function quotaKey(userId: string, windowSeconds: number, now: number, segment: 'tool' | 'write' = 'tool') {
  const window = Math.floor(now / (windowSeconds * 1000));
  return `mcp:${segment}:${windowSeconds}:${window}:${userId}`;
}

/**
 * The shared REST, MCP and legacy import budget. Redis is deliberately required here. Serving
 * an unbounded agent while the shared counter is unreachable defeats the
 * administrator's configured ceiling.
 */
export async function consumeMcpQuota(
  event: H3Event,
  userId: string,
  settings: Pick<McpSettings, 'requestLimit' | 'windowSeconds'>,
  now = Date.now(),
  segment: 'tool' | 'write' = 'tool',
): Promise<number> {
  const key = quotaKey(userId, settings.windowSeconds, now, segment);
  const windowMs = settings.windowSeconds * 1000;
  const secondsRemaining = Math.ceil((windowMs - now % windowMs) / 1000);
  let result: unknown;
  try {
    result = await redis.eval(
      quotaScript,
      1,
      key,
      String(settings.requestLimit),
      String(secondsRemaining)
    );
  } catch {
    throw createError({ statusCode: 503, message: 'API request limit is temporarily unavailable' });
  }

  if (!Array.isArray(result) || !Number.isInteger(result[0]) || !Number.isInteger(result[1]) || !Number.isInteger(result[2])) {
    throw createError({ statusCode: 503, message: 'API request limit is temporarily unavailable' });
  }

  const [allowed, remaining, ttl] = result;
  if (allowed !== 1) {
    const retryAfter = Math.max(1, ttl);
    setHeader(event, 'Retry-After', retryAfter);
    throw createError({
      statusCode: 429,
      message: 'API request limit reached',
      data: { retryAfter },
    });
  }
  return remaining;
}

export const __mcpQuota = { quotaKey, quotaScript };
