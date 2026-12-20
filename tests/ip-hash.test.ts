import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import { hashIP } from '../server/utils/crypto';

// The tracker hashes addresses too (tracker/src/crypto.rs) and both sides
// must agree: the vectors below are asserted in its `matches_node_hash_ip`.
describe('hashIP', () => {
  const previous = process.env.IP_HASH_SECRET;
  beforeAll(() => {
    process.env.IP_HASH_SECRET = 'secret-value';
  });
  afterAll(() => {
    if (previous === undefined) delete process.env.IP_HASH_SECRET;
    else process.env.IP_HASH_SECRET = previous;
  });

  const day = new Date('2026-10-19T23:30:00Z');

  it('matches the tracker', () => {
    expect(hashIP('1.2.3.4', day)).toBe('a3a270d1356c9471');
    expect(hashIP('2001:db8::1', day)).toBe('327812ae81f6ab14');
  });

  it('changes every day (UTC)', () => {
    expect(hashIP('1.2.3.4', new Date('2026-10-19T00:00:00Z'))).toBe(hashIP('1.2.3.4', day));
    expect(hashIP('1.2.3.4', new Date('2026-10-20T00:00:00Z'))).not.toBe(hashIP('1.2.3.4', day));
  });

  it('depends on the secret', () => {
    const first = hashIP('1.2.3.4', day);
    process.env.IP_HASH_SECRET = 'another-secret';
    expect(hashIP('1.2.3.4', day)).not.toBe(first);
    process.env.IP_HASH_SECRET = 'secret-value';
  });

  it('is an HMAC, not a hash of the secret glued to the address', () => {
    const glued = createHash('sha256').update('secret-value:2026-10-19:1.2.3.4').digest('hex').slice(0, 16);
    expect(hashIP('1.2.3.4', day)).not.toBe(glued);
  });
});
