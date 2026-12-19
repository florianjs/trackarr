/**
 * Remote panic trigger: the link and the command shown once to the admin, and
 * how the confirmation page reads the token back.
 *
 * The token sits in the URL fragment (after #): browsers never send that part
 * to the server, so it stays out of access logs and reverse proxies, and a
 * link preview (chat apps, mail scanners) that fetches the page fires nothing.
 */

export const EMERGENCY_PATH = '/emergency';
export const TRIGGER_ENDPOINT = '/api/panic/trigger';

/** What the server generates: base64url of 32 bytes */
const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export function isRemoteToken(value: string): boolean {
  return TOKEN_RE.test(value);
}

/** Link to the confirmation page, token in the fragment */
export function emergencyLink(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, '')}${EMERGENCY_PATH}#${token}`;
}

/** One-line command for a script or a shortcut: fires at once, no confirmation */
export function emergencyCommand(origin: string, token: string): string {
  const url = `${origin.replace(/\/+$/, '')}${TRIGGER_ENDPOINT}`;
  return `curl -X POST ${url} -H 'Content-Type: application/json' -d '{"token":"${token}"}'`;
}

/** Token of a `location.hash` value, or null when missing or malformed */
export function tokenFromHash(hash: string | null | undefined): string | null {
  const value = (hash ?? '').replace(/^#/, '').trim();
  return isRemoteToken(value) ? value : null;
}
