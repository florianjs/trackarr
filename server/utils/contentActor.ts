import type { H3Event } from 'h3';
import type { ContentActor } from '../../shared/utils/contentRights';

/**
 * The member of this request, with the role loaded from the database by
 * requireAuthSession. Call after requireAuthSession so staff flags respect
 * two-factor policy.
 */
export function contentActor(
  event: H3Event,
  user: { id: string; isAdmin?: boolean | null; isModerator?: boolean | null }
): ContentActor {
  const context = (event as { context?: { authUser?: { roleId?: string | null } } }).context;
  return {
    id: user.id,
    roleId: context?.authUser?.roleId ?? null,
    isAdmin: Boolean(user.isAdmin),
    isModerator: Boolean(user.isModerator),
  };
}
