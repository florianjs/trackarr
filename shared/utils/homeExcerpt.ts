const MAX_LENGTH = 180;

/** Keep whole words where possible and reserve three characters for the ellipsis. */
export function homeExcerpt(source?: string | null): string {
  const text = (source ?? '').replace(/\s+/gu, ' ').trim();
  const chars = Array.from(text);
  if (chars.length <= MAX_LENGTH) return text;
  const prefix = chars.slice(0, MAX_LENGTH - 3).join('');
  const boundary = prefix.lastIndexOf(' ');
  const cut = chars[MAX_LENGTH - 3] !== ' ' && boundary > prefix.length * 0.7
    ? prefix.slice(0, boundary) : prefix;
  return cut.trimEnd().replace(/[.,;:!?…]+$/u, '') + '...';
}

/** Take a plain synopsis from a bounded Markdown or BBCode source. Never render HTML in the hero. */
export function releaseExcerpt(source?: string | null): string {
  const plain = (source ?? '')
    .replace(/\[(img|spoiler|code)(?:=[^\]]*)?\][\s\S]*?(?:\[\/\1\]|$)/gi, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\/?(?:b|i|u|s|url|size|color|center|left|right|justify|quote|list|hr|\*)(?:=[^\]]*)?\]|<[^>]*>/gi, '')
    .replace(/(?:https?:\/\/|magnet:)\S+|[*`#~]+/gi, '')
    .trim().split(/\r?\n\s*\r?\n/, 1)[0];
  return homeExcerpt(plain);
}
