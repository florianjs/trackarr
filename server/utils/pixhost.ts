// Recognize older external screenshot links. New screenshots are local.
export function isPixhostUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /(^|\.)pixhost\.(to|cc)$|(^|\.)pixho\.st$/.test(url.hostname);
  } catch {
    return false;
  }
}
