export interface Release {
  id?: string;
  versionGroup?: string | null;
  /** Set by hand: wins over the identifiers and the episode scope */
  mergeGroup?: string | null;
  infoHash: string;
  name: string;
  imdbId: string | null;
  tmdbId: number | null;
  tvdbId: number | null;
  category: { name: string; newznabId?: number | null } | null;
}

export interface Version {
  infoHash: string;
  name: string;
  size: number;
  createdAt: string;
  uploader: string | null;
  seeders: number;
  leechers: number;
  suggested: boolean;
  canDownload?: boolean;
}

export function releaseIdentity(row: Release) {
  const name = row.name.replace(/[._]/g, ' ');
  const code = Math.floor((row.category?.newznabId ?? 0) / 1000);
  const scope = name.match(/\b(?:s\d{1,3}(?:[ .-]*e\d{1,4})*(?:-\d{1,4})?|\d{1,3}x\d{1,4}|(?:season|saison|episode|épisode|ep)\s*\d{1,4})\b/gi)
    ?.join('/').replace(/\s/g,'').toLowerCase();
  const series = !!scope || !!row.tvdbId || code === 5 || /\b(tv|s[eé]ries?|shows?)\b/i.test(row.category?.name ?? '');
  const movie = !series && (code === 2 || /\b(movies?|films?|cin[eé]ma)\b/i.test(row.category?.name ?? ''));
  const year = name.match(/\b(?:19|20)\d{2}\b(?=\s|[)\]]|$)/);
  const title = year && name.slice(0, year.index).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  return { series, movie, scope, title, year: year?.[0] };
}

// Never infer identity from a title alone. TV packs without an explicit
// episode/season scope are ambiguous even when the series ID is shared.
export function matchRelease(a: Release, b: Release) {
  return compareReleases(a, b, releaseIdentity(a), releaseIdentity(b));
}

type Identity = ReturnType<typeof releaseIdentity>;
const sameMerge = (a: Release, b: Release) => !!a.mergeGroup && a.mergeGroup === b.mergeGroup;

function compareReleases(a: Release, b: Release, left: Identity, right: Identity) {
  if (a.infoHash === b.infoHash) return;
  if (sameMerge(a, b)) return 'exact';
  if (left.series !== right.series || (left.series && (!left.scope || left.scope !== right.scope))) return;
  const group = a.versionGroup ?? a.id;
  let shared = !!group && group === (b.versionGroup ?? b.id);
  for (const key of ['imdbId','tmdbId','tvdbId'] as const) {
    if (!a[key] || !b[key]) continue;
    if (a[key] !== b[key]) return;
    if (key !== 'tmdbId' || left.series || (left.movie && right.movie)) shared = true;
  }
  if (shared) return 'exact';
  if (left.movie && right.movie && left.title && left.title === right.title && left.year === right.year) return 'suggested';
}

// A shared series ID can return an entire show's catalogue. Parse each
// candidate once and only compare releases in the same episode scope.
export function countVersions(rows: Release[], candidates: Release[]) {
  const groups = new Map<string, { row: Release; identity: Identity }[]>();
  const merged = new Map<string, number>();
  for (const row of candidates) {
    if (row.mergeGroup) merged.set(row.mergeGroup, (merged.get(row.mergeGroup) ?? 0) + 1);
    const identity = releaseIdentity(row);
    if (identity.series && !identity.scope) continue;
    const key = identity.scope ?? '';
    const group = groups.get(key) ?? [];
    group.push({ row, identity });
    groups.set(key, group);
  }

  const counts = new Map<string, number>();
  for (const row of rows) {
    const left = releaseIdentity(row);
    // Merged releases are counted apart: their scope may differ
    let count = Math.max(1, merged.get(row.mergeGroup ?? '') ?? 0);
    const sameScope = left.series && !left.scope ? [] : groups.get(left.scope ?? '') ?? [];
    for (const candidate of sameScope) {
      if (!sameMerge(row, candidate.row) && compareReleases(row, candidate.row, left, candidate.identity) === 'exact') count++;
    }
    if (count > 1) counts.set(row.infoHash, count);
  }
  return counts;
}

export function releaseFeatures(raw: string) {
  const name = raw.replace(/_/g,' ');
  const labels = (regex: RegExp) => [...new Set(name.match(regex)?.map(token => token.toUpperCase()) ?? [])];
  const resolution = labels(/\b(?:4320p|2160p|1080[pi]|720p|576p|480p|4K|8K)\b/gi)[0]
    ?.replace('4K','2160P').replace('8K','4320P').toLowerCase();
  return {
    resolution,
    source: labels(/\b(?:UHD|Blu[ .-]?ray|BDRip|REMUX|WEB[ .-]?DL|WEBRip|DVD(?:Rip)?|HDTV|HDR10\+?|HDR|Dolby[ .-]?Vision|DV)\b/gi),
    codec: labels(/\b(?:[hx]\.?26[45]|HEVC|AVC|AV1|VP9|Xvid)\b/gi),
    languages: labels(/\b(?:MULTI|VOSTFR|VFF|VFQ|VFI|VF|VO|TRUEFRENCH|FRENCH|FR|FRE|FRA|ENG|ENGLISH|GER|GERMAN|DEU|ITA|SPA|ESP|JPN|JAP|KOR|CHINESE|RUS|ARA|PTBR)\b/gi),
    audio: labels(/\b(?:DTS(?:[ .-]?HD)?(?:[ .-]?MA)?|TrueHD|Atmos|DDP?|E-?AC-?3|AAC|FLAC|OPUS|MP3)(?:[ .-]?[12567]\.\d)?\b/gi),
  };
}
