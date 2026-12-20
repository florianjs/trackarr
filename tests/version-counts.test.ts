import { expect, it } from 'vitest';
import { countVersions, matchRelease, type Release } from '../shared/utils/mediaVersions';

it('counts only exact versions with the same rules as the torrent page', () => {
  const release = (name: string, extra: Partial<Release> = {}) => ({
    name, infoHash: name, category: { name: 'Movies' }, imdbId: null, tmdbId: null, tvdbId: null, ...extra,
  });
  const rows = [
    release('Example 2025 HD', { id: 'a', tmdbId: 7 }),
    release('Example 2025 UHD', { versionGroup: 'a' }),
    release('Example 2025 SD', { tmdbId: 7 }),
    release('Example 2025 VO'),
    release('Show S01E01 HD', { tvdbId: 7 }),
    release('Show S01E01 UHD', { tvdbId: 7 }),
    release('Show S01E02', { tvdbId: 7 }),
    release('Show pack', { tvdbId: 7 }),
    release('Show complete', { tvdbId: 7 }),
  ];
  const counts = countVersions(rows, rows);
  expect([...counts.values()]).toEqual([3, 2, 2, 2, 2]);
  for (const row of rows) {
    const n = rows.filter(other => matchRelease(row, other) === 'exact').length;
    expect(counts.get(row.infoHash)).toBe(n ? n + 1 : undefined);
  }
});
