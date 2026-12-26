export const TRACKARR_LOGO = 'trackarr:kraken';

// Sites that saved the short-lived Hydra mark go back to the Kraken.
export function resolveSiteLogo(logo?: string | null) {
  return !logo || logo === 'trackarr:hydra' ? TRACKARR_LOGO : logo;
}

export function isTrackarrMark(logo?: string, image?: string | null) {
  return !image && resolveSiteLogo(logo) === TRACKARR_LOGO;
}

export function isTrackarrName(name?: string, color?: string | null, bold = true) {
  return !color && bold && (name ?? 'trackarr').trim().toLowerCase() === 'trackarr';
}

/** Shown on the login page until an admin writes another one */
export const DEFAULT_AUTH_SUBTITLE = 'Private BitTorrent Tracker';
