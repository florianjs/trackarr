import { describe, it, expect } from 'vitest';
import { canBountyAction, fillRefusal } from '../shared/utils/bounties';

const requester = { userId: 'req', isStaff: false };
const uploader = { userId: 'up', isStaff: false };
const passerBy = { userId: 'other', isStaff: false };
const staff = { userId: 'mod', isStaff: true };
const otherStaff = { userId: 'mod2', isStaff: true };

describe('accepting a fill', () => {
  const claimedBy = (filledById: string | null) => ({ status: 'claimed', requesterId: 'req', filledById });

  it('is for the requester or staff', () => {
    expect(canBountyAction(claimedBy('up'), 'accept', requester)).toBe(true);
    expect(canBountyAction(claimedBy('up'), 'accept', staff)).toBe(true);
    expect(canBountyAction(claimedBy('up'), 'accept', passerBy)).toBe(false);
    expect(canBountyAction(claimedBy('up'), 'accept', uploader)).toBe(false);
  });

  it('is never for the member the reward goes to', () => {
    // A moderator proposed their own torrent: someone else decides
    expect(canBountyAction(claimedBy('mod'), 'accept', staff)).toBe(false);
    expect(canBountyAction(claimedBy('mod'), 'accept', otherStaff)).toBe(true);
    expect(canBountyAction(claimedBy('mod'), 'accept', requester)).toBe(true);
    // They may still withdraw it
    expect(canBountyAction(claimedBy('mod'), 'reject', staff)).toBe(true);
  });

  it('still works when the uploader account is gone', () => {
    expect(canBountyAction(claimedBy(null), 'accept', requester)).toBe(true);
  });
});

describe('who may fill with which torrent', () => {
  const bounty = { requesterId: 'req', rejectedTorrentIds: ['t-refused'] };
  const mine = { id: 't1', uploaderId: 'up' };

  it('lets the uploader propose their own torrent', () => {
    expect(fillRefusal(bounty, mine, uploader)).toBeNull();
  });

  it('lets the requester and staff point at someone else torrent', () => {
    expect(fillRefusal(bounty, mine, requester)).toBeNull();
    expect(fillRefusal(bounty, mine, staff)).toBeNull();
    // A moderator may propose their own upload too (and then cannot accept it)
    expect(fillRefusal(bounty, { id: 't2', uploaderId: 'mod' }, staff)).toBeNull();
  });

  it('refuses a member with no stake in the torrent', () => {
    expect(fillRefusal(bounty, mine, passerBy)).toBe('not-uploader');
  });

  it('never lets the requester be paid by their own bounty', () => {
    const own = { id: 't3', uploaderId: 'req' };
    expect(fillRefusal(bounty, own, requester)).toBe('own-request');
    expect(fillRefusal(bounty, own, staff)).toBe('own-request');
    expect(fillRefusal(bounty, own, passerBy)).toBe('own-request');
  });

  it('does not let a refused torrent come back from its uploader', () => {
    const refused = { id: 't-refused', uploaderId: 'up' };
    expect(fillRefusal(bounty, refused, uploader)).toBe('rejected');
    // Those who decide may change their mind
    expect(fillRefusal(bounty, refused, requester)).toBeNull();
    expect(fillRefusal(bounty, refused, staff)).toBeNull();
    // Another upload of the same member is a new proposal
    expect(fillRefusal(bounty, { id: 't4', uploaderId: 'up' }, uploader)).toBeNull();
  });

  it('copes with a bounty read without its refusals', () => {
    expect(fillRefusal({ requesterId: 'req' }, mine, uploader)).toBeNull();
    expect(fillRefusal({ requesterId: 'req', rejectedTorrentIds: null }, mine, uploader)).toBeNull();
  });
});
