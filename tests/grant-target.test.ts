import { describe, it, expect } from 'vitest';
import { parseGrantTarget } from '../server/utils/grantTarget';

describe('parseGrantTarget', () => {
  it('reads a username, as typed or with a leading @', () => {
    expect(parseGrantTarget('alice')).toEqual({ by: 'username', username: 'alice' });
    expect(parseGrantTarget('  @Alice_42 ')).toEqual({ by: 'username', username: 'Alice_42' });
  });

  it('reads a user ID, whatever its case', () => {
    expect(parseGrantTarget('3F2504E0-4F89-41D3-9A0C-0305E82C3301')).toEqual({
      by: 'id',
      id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    });
  });

  it('takes a name made of hex digits for a username, not an ID', () => {
    expect(parseGrantTarget('deadbeef')).toEqual({ by: 'username', username: 'deadbeef' });
    expect(parseGrantTarget('3f2504e0-4f89')).toEqual({ by: 'username', username: '3f2504e0-4f89' });
  });

  it('refuses an empty or oversized value', () => {
    expect(parseGrantTarget('')).toBeNull();
    expect(parseGrantTarget('   ')).toBeNull();
    expect(parseGrantTarget('@')).toBeNull();
    expect(parseGrantTarget('a'.repeat(101))).toBeNull();
  });
});
