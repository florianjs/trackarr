export interface ApiRateLimitDraft {
  windowSeconds: number;
  limits: Record<'requests' | 'writes', number>;
}

const inRange = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

/** Same bounds as mcpSettingsSchema. A cleared number field holds an empty string. */
export function validRateLimit({ windowSeconds, limits }: ApiRateLimitDraft) {
  return inRange(windowSeconds, 10, 3600) && inRange(limits.requests, 1, 1000) && inRange(limits.writes, 1, 500);
}
