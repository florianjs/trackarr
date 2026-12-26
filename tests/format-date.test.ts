import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatDate } from '../app/utils/format';

const options = { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } as const;
const dates = ['2026-12-26T10:19:11.000Z', '2024-02-29T23:59:59.999Z', '1999-01-01T00:00:00Z'];

describe('formatDate', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows the current locale, with the same text as toLocaleDateString', () => {
    for (const locale of ['en', 'fr', 'es', 'de', 'it', 'zh', 'ja', 'ru', 'ar', 'en']) {
      vi.stubGlobal('tryUseNuxtApp', () => ({ $i18n: { locale: { value: locale } } }));
      for (const date of dates) {
        expect(formatDate(date)).toBe(new Date(date).toLocaleDateString(locale, options));
      }
    }
  });

  it('does not throw on an invalid date', () => {
    vi.stubGlobal('tryUseNuxtApp', () => undefined);
    expect(formatDate('nope')).toBe('Invalid Date');
  });
});
