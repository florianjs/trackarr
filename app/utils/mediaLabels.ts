import type { MediaTrack } from '../../shared/utils/mediaPlayer';

const codecs: Record<string, string> = {
  eac3: 'Dolby Digital Plus', ac3: 'Dolby Digital', truehd: 'Dolby TrueHD', dts: 'DTS', aac: 'AAC', opus: 'Opus',
  mp3: 'MP3', flac: 'FLAC', vorbis: 'Vorbis', subrip: 'SRT', ass: 'ASS', webvtt: 'WebVTT', mov_text: 'Text',
  hdmv_pgs_subtitle: 'PGS', dvd_subtitle: 'VobSub', dvb_subtitle: 'DVB',
};

/** 65 → 1:05, 6720 → 1:52:00 */
export function mediaClock(value: number) {
  const s = Math.max(0, Math.floor(value || 0));
  const minutes = Math.floor(s / 60) % 60;
  const hours = Math.floor(s / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (hours ? hours + ':' + pad(minutes) : minutes) + ':' + pad(s % 60);
}

const quality = /\b(?:2160p|1080[pi]|720p|576p|480p|4K|UHD|WEB(?:-?DL|-?Rip)?|Blu-?Ray|BDRip|BRRip|DVD(?:Rip)?|HDTV|REMUX|MULTI|VOSTFR|VFF|VFQ|[HX]\.?26[45]|HEVC|AV1)\b/i;

/** Folder, extension and dots removed. The title, episode number and technical part are kept apart. */
export function mediaFileLabel(path: string) {
  let name = path.split('/').pop()!.replace(/\.[a-z0-9]{2,5}$/i, '');
  // Keep the dots of H.264 and 5.1
  if (!name.includes(' ')) name = name.replace(/(?<=\b[HhXx])\.(?=26\d)|(?<=(?:^|\D)\d)\.(?=\d(?:\D|$))/g, '\0').replace(/[._]+/g, ' ').replaceAll('\0', '.');
  name = name.trim();
  const cut = quality.exec(name)?.index || name.length;
  const found = /\bS\d{1,2} ?E\d{1,3}(?:-?E?\d{1,3})?\b/i.exec(name);
  const episode = found?.[0].toUpperCase().replace(' ', '');
  // "Show S01E03 The Lighthouse 1080p": the episode name if there is one, or the show
  const after = found ? name.slice(found.index + found[0].length, Math.max(cut, found.index + found[0].length)) : '';
  const clean = (text: string) => text.replace(/^[\s([-]+|[\s([-]+$/g, '');
  const title = clean(after) || clean(found ? name.slice(0, found.index) : name.slice(0, cut)) || name;
  return { name, title, episode, details: name.slice(cut) };
}

export function isAudioFile(name: string) {
  return /\.(mp3|m4a|flac|ogg|opus|aac|wav|wma|ac3|eac3|dts|aiff?|ape|alac|mka|weba)$/i.test(name);
}

/** The server sends "#2  fre · Commentary · eac3", or a file name for external subtitles. */
export function mediaTrackLabel(track: MediaTrack, locale: string) {
  const match = /^#\d+\s+(.+)$/.exec(track.label);
  if (!match) return { name: mediaFileLabel(track.label).name, detail: '' };
  const parts = match[1]!.split(' · ');
  const codec = parts.pop()!;
  const code = /^[a-z]{2,3}$/.test(parts[0] ?? '') ? parts.shift()! : '';
  let language = '';
  if (code && code !== 'und') {
    try {
      language = new Intl.DisplayNames(locale, { type: 'language' }).of(code) ?? '';
      language = language.charAt(0).toLocaleUpperCase(locale) + language.slice(1);
    } catch { language = code; }
  }
  const title = parts.join(' · ');
  return {
    name: language && title && title.toLowerCase() !== language.toLowerCase() ? `${language} (${title})` : language || title,
    detail: codecs[codec] ?? codec.toUpperCase(),
  };
}
