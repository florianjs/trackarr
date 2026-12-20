/**
 * Last sign-in address of an account (users.last_ip). Kept by default: the
 * multi-account guard compares it, and banning a member bans it too.
 *
 * STORE_LAST_LOGIN_IP=false: never written, and what was stored before is
 * erased when the server starts (server/plugins/last-login-ip.ts). Both
 * features above then have nothing to work with.
 */
export function storesLastLoginIp(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.STORE_LAST_LOGIN_IP?.trim().toLowerCase() !== 'false';
}

/** What goes in users.last_ip for a sign-up or a sign-in from `ip` */
export function lastLoginIpToStore(ip: string | null, env: NodeJS.ProcessEnv = process.env): string | null {
  return storesLastLoginIp(env) ? ip : null;
}
