import type { PublicUser } from '~~/types/auth';

type Access = Pick<PublicUser, 'id' | 'isAdmin' | 'isModerator'> &
  Partial<Pick<PublicUser, 'username' | 'paymentPending' | 'ipHold' | 'twoFactorSetup'>>;

/**
 * Whether the browser must read its session again after /api/auth/status:
 * signed out, another account, a new username or changed rights. Transfer totals change with
 * every announce and come with the status itself, so they do not count.
 */
export function sessionOutdated(current: Access | null | undefined, fresh: Access | null | undefined): boolean {
  if (!current || !fresh) return Boolean(current) !== Boolean(fresh);
  return current.id !== fresh.id || current.username !== fresh.username ||
    (['isAdmin', 'isModerator', 'paymentPending', 'ipHold', 'twoFactorSetup'] as const)
      .some(key => Boolean(current[key]) !== Boolean(fresh[key]));
}
