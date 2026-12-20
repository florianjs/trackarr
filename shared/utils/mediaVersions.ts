export interface Release {
  id?: string;
  versionGroup?: string | null;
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
  if (a.infoHash === b.infoHash) return;
  const left = releaseIdentity(a);
  const right = releaseIdentity(b);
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
