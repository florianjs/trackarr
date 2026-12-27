export interface ApiRateLimitDraft { windowSeconds: number; requestLimit: number }

const inRange = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

/** Same bounds as mcpSettingsSchema. A cleared number field holds an empty string. */
export function validRateLimit({ windowSeconds, requestLimit }: ApiRateLimitDraft) {
  return inRange(windowSeconds, 10, 3600) && inRange(requestLimit, 1, 1000);
}
