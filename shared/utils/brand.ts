export const TRACKARR_LOGO = 'trackarr:hydra';

// The original built-in mark was saved as an icon name on existing sites.
export function resolveSiteLogo(logo?: string | null) {
  return !logo || logo === 'trackarr:kraken' ? TRACKARR_LOGO : logo;
}

export function isTrackarrMark(logo?: string, image?: string | null) {
  return !image && resolveSiteLogo(logo) === TRACKARR_LOGO;
}

export function isTrackarrName(name?: string, color?: string | null, bold = true) {
  return !color && bold && (name ?? 'trackarr').trim().toLowerCase() === 'trackarr';
}
