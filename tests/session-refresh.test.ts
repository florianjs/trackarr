import { describe, expect, it } from 'vitest';
import { sessionOutdated } from '../app/utils/sessionRefresh';

const member = { id: 'a', isAdmin: false, isModerator: false, paymentPending: false, ipHold: false, twoFactorSetup: false };

describe('sessionOutdated', () => {
  it('ignores transfer totals and missing optional flags', () => {
    expect(sessionOutdated({ ...member, uploaded: 1 } as never, { ...member, uploaded: 2 } as never)).toBe(false);
    expect(sessionOutdated({ id: 'a', isAdmin: false, isModerator: false }, member)).toBe(false);
  });

  it('reads the session again after a revocation or another sign-in', () => {
    expect(sessionOutdated({ ...member, username: 'before' }, { ...member, username: 'after' })).toBe(true);
    expect(sessionOutdated(member, null)).toBe(true);
    expect(sessionOutdated(null, member)).toBe(true);
    expect(sessionOutdated(member, { ...member, id: 'b' })).toBe(true);
    expect(sessionOutdated(null, null)).toBe(false);
  });

  it.each(['isAdmin', 'isModerator', 'paymentPending', 'ipHold', 'twoFactorSetup'])('follows a change of %s', (key) => {
    expect(sessionOutdated(member, { ...member, [key]: true })).toBe(true);
    expect(sessionOutdated({ ...member, [key]: true }, member)).toBe(true);
  });
});
