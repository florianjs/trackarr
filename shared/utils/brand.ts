export const TRACKARR_LOGO = 'trackarr:kraken';

export function isKrakenMark(logo?: string, image?: string | null) {
  return !image && (!logo || logo === TRACKARR_LOGO);
}

export function isTrackarrName(name?: string, color?: string | null, bold = true) {
  return !color && bold && (name ?? 'trackarr').trim().toLowerCase() === 'trackarr';
}
