export function categoryIcon(name?: string) {
  if (!name) return 'ph:folder-simple';
  if (/movie|film|cin[eé]|pel[ií]cula|电影|映画|кино|فيلم/i.test(name)) return 'ph:film-slate';
  if (/tv|s[eé]rie|show|сериал|ドラマ|剧|مسلسل/i.test(name)) return 'ph:television';
  if (/game|jeux|spiel|gioc|juego|игр|游戏|ゲーム|ألعاب/i.test(name)) return 'ph:game-controller';
  if (/book|livre|buch|libro|libri|книг|书|本|كتب/i.test(name)) return 'ph:books';
  if (/music|audio|musique|musik|музык|音|موسيقى/i.test(name)) return 'ph:music-notes';
  if (/docu|doku|докум|紀錄|纪录|ドキュ|وثائق/i.test(name)) return 'ph:planet';
  return 'ph:folder-simple';
}

export function thumbnail(row: { poster?: string | null; banner?: string | null }) {
  if (row.banner && /^banner-[a-f0-9]{16}\.webp$/.test(row.banner)) return '/uploads/' + row.banner;
  if (row.poster && /^poster-[a-f0-9]{16}\.webp$/.test(row.poster)) return '/uploads/' + row.poster;
}

// Supplement the original release name with a few technical markers, when present.
export function releaseTags(name: string) {
  const tokens = name.replace(/_/g, ' ').match(/\b(?:2160p|1080p|720p|4K|HDR10|HDR|BluRay|WEB-DL|WEBRip|[hx]\.?26[45]|HEVC|AV1|FLAC|MP3|EPUB|PDF|PC|PS[345]|Switch|Xbox|S\d{1,2}(?:E\d{1,3})?|v\d+(?:\.\d+)+)\b/gi);
  return [...new Set(tokens)].slice(0, 3);
}
