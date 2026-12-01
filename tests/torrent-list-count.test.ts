import { describe, expect, it } from 'vitest';
import { listCountKey } from '../server/utils/torrentListCount';

const base = { terms: [], categoryIds: [], pendingOnly: false, staff: false };

describe('cache key of the torrent list total', () => {
  it('is the same for the same filters, whatever the case or the order', () => {
    expect(listCountKey({ ...base, terms: ['Dark', 'river'] })).toBe(
      listCountKey({ ...base, terms: ['RIVER', 'dark', 'dark'] })
    );
    expect(listCountKey({ ...base, categoryIds: ['b', 'a'] })).toBe(
      listCountKey({ ...base, categoryIds: ['a', 'b', 'a'] })
    );
  });

  it('never mixes what staff and members may count', () => {
    expect(listCountKey({ ...base, staff: true })).not.toBe(listCountKey(base));
    expect(listCountKey({ ...base, staff: true, pendingOnly: true })).not.toBe(
      listCountKey({ ...base, staff: true })
    );
  });

  it('separates different searches and categories', () => {
    expect(listCountKey({ ...base, terms: ['dark'] })).not.toBe(listCountKey({ ...base, terms: ['river'] }));
    expect(listCountKey({ ...base, terms: ['a'] })).not.toBe(listCountKey({ ...base, categoryIds: ['a'] }));
    expect(listCountKey({ ...base, categoryIds: ['a'] })).not.toBe(listCountKey(base));
  });
});
