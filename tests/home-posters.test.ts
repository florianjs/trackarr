import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE } from '../shared/utils/appearance';

const loaders = vi.hoisted(() => ({
  latest: vi.fn(),
  features: vi.fn(),
  ranking: vi.fn(),
  stats: vi.fn(),
}));

vi.mock('../server/utils/homeSelection', () => ({
  searchIllustrated: loaders.latest,
  selectFeatures: loaders.features,
}));
vi.mock('../server/redis/cache', () => ({ getStatsMany: loaders.stats }));
vi.mock('../server/db', async () => {
  const schema = await import('../server/db/schema');
  const query = {
    from: () => query,
    leftJoin: () => query,
    where: () => query,
    orderBy: () => query,
    limit: () => query,
    prepare: () => ({ execute: loaders.ranking }),
  };
  return { db: { select: () => query }, schema };
});

const { homePosters } = await import('../server/utils/homePosters');
const home = DEFAULT_APPEARANCE.home;

describe('member homepage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    loaders.latest.mockResolvedValue([]);
    loaders.ranking.mockResolvedValue([]);
    loaders.features.mockResolvedValue([]);
    loaders.stats.mockResolvedValue(new Map());
  });

  it('uses one latest list for the default hero and shelf, and one query for both charts', async () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({ infoHash: String(i) }));
    loaders.latest.mockResolvedValue(rows);
    loaders.ranking.mockResolvedValue([{ infoHash: '0', comments: 3 }]);
    loaders.stats.mockResolvedValue(new Map([['0', { completed: 8 }]]));
    const result = await homePosters(home);
    expect(result.latest).toHaveLength(8);
    expect(result.featured?.settings.picks).toEqual(['0', '1', '2', '3', '4']);
    expect(result.rankings?.downloads[0]?.downloads).toBe(8);
    expect(result.rankings?.comments[0]?.comments).toBe(3);
    expect(loaders.latest).toHaveBeenCalledTimes(1);
    expect(loaders.ranking).toHaveBeenCalledTimes(1);
    expect(loaders.features).not.toHaveBeenCalled();
  });

  it('does no poster work with all visual sections hidden', async () => {
    await homePosters({ ...home, sections: [{ id: 'account', visible: true }] });
    for (const loader of Object.values(loaders)) expect(loader).not.toHaveBeenCalled();
  });

  it('keeps category and ranking rules separate from the unfiltered shelf', async () => {
    loaders.latest.mockResolvedValue([{ infoHash: 'a' }]);
    loaders.features.mockResolvedValue([{ infoHash: 'b' }]);
    const result = await homePosters({
      ...home, rule: { category: 'films', sort: 'downloads', bannerOnly: true, limit: 1 },
    });
    expect(result.latest?.[0]?.infoHash).toBe('a');
    expect(result.featured?.settings.picks).toEqual(['b']);
    expect(result.featured?.settings.rule?.category).toBe('');
  });

  it('omits drafts and captions for a manual pick that is no longer visible', async () => {
    const settings = {
      ...home, source: 'manual' as const, picks: ['hidden'], title: 'draft',
      captions: [{ hash: 'hidden', title: 'private', text: '' }],
    };
    loaders.features.mockResolvedValueOnce([{ infoHash: 'hidden' }]);
    expect((await homePosters(settings)).featured?.settings.picks).toEqual(['hidden']);
    const next = await homePosters(settings);
    expect(JSON.stringify(next)).not.toMatch(/hidden|private|draft/);
  });
});
