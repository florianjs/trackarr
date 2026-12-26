import { describe, expect, it } from 'vitest';
import { browserCacheMs } from '../app/utils/sharedAge';

describe('BROWSER_CACHE_SECONDS', () => {
  it.each([undefined, '', ' ', 'abc', '-5', '1.5', '5m'])('keeps five minutes for %j', (value) => {
    expect(browserCacheMs(value)).toBe(300_000);
  });

  it('reads whole seconds, 0 included, up to one hour', () => {
    expect(browserCacheMs('0')).toBe(0);
    expect(browserCacheMs(' 60 ')).toBe(60_000);
    expect(browserCacheMs('999999')).toBe(3_600_000);
  });
});
