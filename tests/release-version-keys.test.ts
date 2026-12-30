import { describe, expect, it, vi } from 'vitest';

vi.mock('../server/redis/cache', () => ({ getStatsMany: vi.fn() }));
vi.mock('../server/db', async () => {
  const { drizzle } = await import('drizzle-orm/postgres-js');
  const schema = await import('../server/db/schema');
  return { schema, db: drizzle.mock({ schema }) };
});
const { mediaKeys } = await import('../server/utils/releaseVersions');

const row = { name: 'x', infoHash: 'h', category: null };

describe('keys used to find other versions', () => {
  it('removes duplicates and missing identifiers, but keeps a zero', () => {
    expect(mediaKeys([
      { ...row, id: 'a', imdbId: 'tt1', tmdbId: 0 },
      { ...row, id: 'b', imdbId: 'tt1', tvdbId: 7, versionGroup: 'a' },
    ] as never)).toEqual({ imdb: ['tt1'], tmdb: [0], tvdb: [7], groups: ['a'], originals: ['a'], merged: [] });
  });

  it('has no key for a release without any identifier', () => {
    expect(Object.values(mediaKeys([row] as never)).flat()).toEqual([]);
  });
});
