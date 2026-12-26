import { describe, expect, it } from 'vitest';
import { staffNetworkPolicy } from '../../server/utils/staffNetwork';

const admin = { isAdmin: true, isModerator: false };
const moderator = { isAdmin: false, isModerator: true };
const member = { isAdmin: false, isModerator: false };
describe('staff network policy', () => {
  it('is optional and never affects ordinary members', () => {
    expect(staffNetworkPolicy('').allows(admin, 'unknown')).toBe(true);
    expect(staffNetworkPolicy('192.0.2.3').allows(member, 'unknown')).toBe(true);
  });
  it('checks both roles, including IPv6 and mapped IPv4 exits', () => {
    const policy = staffNetworkPolicy('192.0.2.3, 2001:db8::1');
    for (const role of [admin, moderator]) {
      expect(policy.allows(role, '::ffff:192.0.2.3')).toBe(true);
      expect(policy.allows(role, '2001:db8:0:0:0:0:0:1')).toBe(true);
      expect(policy.allows(role, '192.0.2.4')).toBe(false);
      expect(policy.allows(role, 'unknown')).toBe(false);
    }
  });
  it('fails closed on malformed configuration', () => {
    for (const spec of ['192.0.2.3, typo', '0.0.0.0/0', '192.0.2.3,']) {
      expect(staffNetworkPolicy(spec).allows(admin, '192.0.2.3')).toBe(false);
    }
  });
});
