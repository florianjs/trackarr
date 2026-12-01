/**
 * Bounty state machine, shared by the API and the pages so buttons match
 * what the server accepts
 */
export type BountyStatus = 'open' | 'claimed' | 'filled' | 'cancelled';
export type BountyAction = 'contribute' | 'fill' | 'accept' | 'reject' | 'cancel' | 'edit' | 'delete';

export interface BountyActor {
  userId: string;
  isStaff: boolean;
}

/**
 * Who may do what on a bounty, given its state.
 * - open: anyone contributes or submits a fill (with which torrent: see
 *   fillRefusal); requester/staff cancel or edit
 * - claimed (fill pending review): requester/staff accept or reject, but
 *   nobody accepts a fill that pays themselves; staff may also cancel
 *   (refund) or edit
 * - filled / cancelled: final, staff may still fix the text
 * - delete: staff only, any state (spam, duplicates)
 */
export function canBountyAction(
  bounty: { status: string; requesterId: string; filledById?: string | null },
  action: BountyAction,
  actor: BountyActor
): boolean {
  const isOwnerOrStaff = actor.userId === bounty.requesterId || actor.isStaff;

  switch (action) {
    case 'contribute':
      return bounty.status === 'open';
    case 'fill':
      return bounty.status === 'open';
    case 'accept':
      // The reward goes to `filledById`: a staff member who proposed their
      // own torrent leaves the decision to the requester or another staff member
      return bounty.status === 'claimed' && isOwnerOrStaff && bounty.filledById !== actor.userId;
    case 'reject':
      return bounty.status === 'claimed' && isOwnerOrStaff;
    case 'cancel':
      return (bounty.status === 'open' && isOwnerOrStaff) || (bounty.status === 'claimed' && actor.isStaff);
    case 'edit':
      return (bounty.status === 'open' && isOwnerOrStaff) || actor.isStaff;
    case 'delete':
      return actor.isStaff;
    default:
      return false;
  }
}

export type FillRefusal = 'own-request' | 'not-uploader' | 'rejected';

/**
 * Why `actor` may not propose `torrent` for an open bounty, or null when they
 * may. A fill is a claim on the reward, and the reward goes to the torrent's
 * uploader. So:
 * - the uploader proposes their own torrent;
 * - the requester and staff may point at someone else's torrent (it is then
 *   theirs to accept, and the uploader is paid);
 * - anyone else has no stake in it and is refused: a proposal freezes the
 *   bounty until it is reviewed, which must not be free for a passer-by;
 * - a torrent uploaded by the requester never fills their own bounty (they
 *   would get their points back as a "reward");
 * - a torrent the requester or staff refused cannot be proposed again by its
 *   uploader: rejecting ends it, the bounty cannot be kept frozen by
 *   resubmitting. The requester and staff may change their mind.
 */
export function fillRefusal(
  bounty: { requesterId: string; rejectedTorrentIds?: readonly string[] | null },
  torrent: { id: string; uploaderId: string },
  actor: BountyActor
): FillRefusal | null {
  if (torrent.uploaderId === bounty.requesterId) return 'own-request';

  const decides = actor.userId === bounty.requesterId || actor.isStaff;
  if (decides) return null;

  if (torrent.uploaderId !== actor.userId) return 'not-uploader';
  if (bounty.rejectedTorrentIds?.includes(torrent.id)) return 'rejected';
  return null;
}
