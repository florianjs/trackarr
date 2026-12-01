import { describe, it, expect, vi } from 'vitest';

vi.mock('../server/db', () => ({ db: {}, schema: {} }));

const {
  REDACTED,
  MAX_SUMMARY_LENGTH,
  actionPrefixPattern,
  actorRole,
  buildAdminLogRow,
  changedKeys,
  cleanSummary,
  describeFields,
  describeRoleChange,
  flattenFields,
  isActionCode,
  redactMetadata,
  staffLabel,
} = await import('../server/utils/adminLog');

describe('action codes', () => {
  it('accepts dotted lowercase codes', () => {
    expect(isActionCode('user.ban')).toBe(true);
    expect(isActionCode('settings.payments.monero.setup')).toBe(true);
    expect(isActionCode('shop_item.update')).toBe(true);
  });

  it('refuses anything else', () => {
    for (const code of ['', 'User.ban', 'user..ban', '.user', 'user.', 'user ban', "user'--", 'a'.repeat(81)]) {
      expect(isActionCode(code), code).toBe(false);
    }
  });
});

describe('actorRole', () => {
  it('names the strongest role', () => {
    expect(actorRole({ id: 'u1', isAdmin: true, isModerator: true })).toBe('admin');
    expect(actorRole({ id: 'u1', isAdmin: false, isModerator: true })).toBe('moderator');
    expect(actorRole({ id: 'u1' })).toBe('member');
  });

  it('is anonymous without a session (panic restore)', () => {
    expect(actorRole(null)).toBe('anonymous');
    expect(actorRole(undefined)).toBe('anonymous');
  });
});

describe('cleanSummary', () => {
  it('keeps a plain sentence, on one line', () => {
    expect(cleanSummary('  Banned alice\n and their last IP address ')).toBe(
      'Banned alice and their last IP address'
    );
  });

  it('removes what is shaped like a credential', () => {
    const passkey = 'ab'.repeat(16);
    const viewKey = '0f'.repeat(32);
    const out = cleanSummary(
      `Reset ${passkey}, key tk_AbCdEf0123456789, wallet ${viewKey}, xpub6CUGRUonZSQ4TWtTMmzXdrXDtypWKiKrhko4egpiMZbpiaQL2jkwSB1icqYh2cfDfVxdx4df189oLKnC5fSwqPfgyP3hooxujYzAu3fDVmz`
    );
    expect(out).not.toContain(passkey);
    expect(out).not.toContain('tk_AbCdEf');
    expect(out).not.toContain(viewKey);
    expect(out).not.toContain('xpub6CUG');
    expect(out.split(REDACTED).length - 1).toBe(4);
  });

  it('removes URLs: a webhook or RPC address may carry a key', () => {
    const out = cleanSummary('Set the RPC to https://rpc.example.com/?api-key=secret and redis://:pw@redis:6379');
    expect(out).toBe(`Set the RPC to ${REDACTED} and ${REDACTED}`);
  });

  it('is bounded', () => {
    const out = cleanSummary('x'.repeat(1000));
    expect(out.length).toBe(MAX_SUMMARY_LENGTH);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('redactMetadata', () => {
  it('keeps small non-secret details', () => {
    expect(
      redactMetadata({
        amount: -50,
        reason: 'duplicate upload',
        before: { isAdmin: false, isModerator: true },
        enabled: true,
        note: null,
      })
    ).toEqual({
      amount: -50,
      reason: 'duplicate upload',
      before: { isAdmin: false, isModerator: true },
      enabled: true,
      note: null,
    });
  });

  it('redacts by key name, whatever the value', () => {
    const out = redactMetadata({
      passkey: 'short',
      apiKey: 'tk_x',
      api_key: 'x',
      xpub: 'zpub…',
      panicPassword: 'hunter2',
      viewKey: 'aa',
      webhookUrl: 'https://discord.com/api/webhooks/1/abc',
      rpcUrl: 'https://rpc.example.com',
      codes: ['A', 'B'],
      inviteCode: 'C',
      nested: { sessionToken: 'abc', authVerifier: 'v' },
    });
    expect(out).toEqual({
      passkey: REDACTED,
      apiKey: REDACTED,
      api_key: REDACTED,
      xpub: REDACTED,
      panicPassword: REDACTED,
      viewKey: REDACTED,
      webhookUrl: REDACTED,
      rpcUrl: REDACTED,
      codes: REDACTED,
      inviteCode: REDACTED,
      nested: { sessionToken: REDACTED, authVerifier: REDACTED },
    });
  });

  it('redacts by shape under an innocent key', () => {
    const passkey = 'cd'.repeat(20);
    const out = redactMetadata({
      detail: `old key ${passkey}`,
      link: 'see https://evil.example/x?token=1',
      list: ['tk_0123456789abcdef', 'fine'],
    });
    expect(out).toEqual({
      detail: `old key ${REDACTED}`,
      link: `see ${REDACTED}`,
      list: [REDACTED, 'fine'],
    });
  });

  it('keeps info hashes under their own key only', () => {
    const hash = 'ab'.repeat(20);
    expect(redactMetadata({ infoHashes: [hash], infoHash: hash, other: hash })).toEqual({
      infoHashes: [hash],
      infoHash: hash,
      other: REDACTED,
    });
  });

  it('bounds strings, lists and depth, and drops what JSON cannot hold', () => {
    const out = redactMetadata({
      long: 'y'.repeat(500),
      many: Array.from({ length: 100 }, (_, i) => i),
      deep: { a: { b: { c: 'too deep' } } },
      when: new Date('2026-12-01T10:00:00.000Z'),
      big: 10n,
      skip: undefined,
      fn: () => 1,
      nan: Number.NaN,
    }) as Record<string, unknown>;
    expect((out.long as string).length).toBe(200);
    expect(out.many).toHaveLength(25);
    expect(out.deep).toEqual({ a: {} });
    expect(out.when).toBe('2026-12-01T10:00:00.000Z');
    expect(out.big).toBe('10');
    expect('skip' in out).toBe(false);
    expect('fn' in out).toBe(false);
    expect(out.nan).toBeNull();
  });

  it('returns null when nothing is left', () => {
    expect(redactMetadata(null)).toBeNull();
    expect(redactMetadata(undefined)).toBeNull();
    expect(redactMetadata({})).toBeNull();
    expect(redactMetadata({ skip: undefined })).toBeNull();
    expect(redactMetadata(['a'] as unknown as Record<string, unknown>)).toBeNull();
  });
});

describe('settings changes', () => {
  it('lists the fields that differ, sorted', () => {
    expect(
      changedKeys(
        { enabled: false, price: '0.001', hosts: ['a'], same: 1 },
        { enabled: true, price: '0.001', hosts: ['a', 'b'], same: 1, added: 'x' }
      )
    ).toEqual(['added', 'enabled', 'hosts']);
    expect(changedKeys(null, { a: 1 })).toEqual(['a']);
    expect(changedKeys({ a: 1 }, { a: 1 })).toEqual([]);
  });

  it('flattens nested settings to dotted names', () => {
    expect(flattenFields({ enabled: true, btc: { xpub: 'zpub', price: '1' }, list: [1, 2] })).toEqual({
      enabled: true,
      'btc.xpub': 'zpub',
      'btc.price': '1',
      list: [1, 2],
    });
  });

  it('names changed payment fields without their values', () => {
    const before = flattenFields({ btc: { xpub: 'zpubOLD', price: '1' }, sol: { address: 'A' } });
    const after = flattenFields({ btc: { xpub: 'zpubNEW', price: '1' }, sol: { address: 'A' } });
    const summary = cleanSummary(describeFields('Updated payment settings', changedKeys(before, after)));
    expect(summary).toBe('Updated payment settings: btc.xpub');
    expect(summary).not.toContain('zpub');
  });

  it('describes a list of fields, bounded', () => {
    expect(describeFields('Updated settings', [])).toBe('Updated settings: no change');
    expect(describeFields('Updated settings', ['a', 'b'])).toBe('Updated settings: a, b');
    const many = Array.from({ length: 15 }, (_, i) => `f${i}`);
    expect(describeFields('Updated settings', many)).toMatch(/f11, and 3 more$/);
  });
});

describe('role changes', () => {
  it('labels the flags', () => {
    expect(staffLabel({ isAdmin: false, isModerator: false })).toBe('member');
    expect(staffLabel({ isAdmin: true, isModerator: false })).toBe('admin');
    expect(staffLabel({ isAdmin: true, isModerator: true })).toBe('admin+moderator');
  });

  it('says from what to what', () => {
    expect(
      describeRoleChange('alice', { isAdmin: false, isModerator: false }, { isAdmin: true, isModerator: false })
    ).toBe('Changed alice from member to admin');
    expect(
      describeRoleChange('bob', { isAdmin: true, isModerator: false }, { isAdmin: false, isModerator: true })
    ).toBe('Changed bob from admin to moderator');
    expect(
      describeRoleChange('carol', { isAdmin: false, isModerator: true }, { isAdmin: false, isModerator: true })
    ).toBe('Confirmed carol as moderator (no change)');
  });
});

describe('actionPrefixPattern', () => {
  it('turns a prefix into a LIKE pattern', () => {
    expect(actionPrefixPattern('user')).toBe('user%');
    expect(actionPrefixPattern(' Settings.Payments. ')).toBe('settings.payments%');
  });

  it('escapes the LIKE wildcard that action codes may hold', () => {
    expect(actionPrefixPattern('shop_item')).toBe('shop\\_item%');
  });

  it('refuses what cannot be an action code', () => {
    for (const value of ['', '   ', '%', 'user%', "user'; drop table", 'a b', null, undefined]) {
      expect(actionPrefixPattern(value), String(value)).toBeNull();
    }
  });
});

describe('buildAdminLogRow', () => {
  const now = new Date('2026-12-01T12:00:00.000Z');

  it('builds the stored row', () => {
    const row = buildAdminLogRow(
      { id: 'admin-1', isAdmin: true, isModerator: false },
      {
        action: 'user.ban',
        targetType: 'user',
        targetId: 'user-2',
        summary: 'Banned bob',
        metadata: { reason: 'spam', passkey: 'x' },
      },
      'iphash',
      now,
      'row-1'
    );
    expect(row).toEqual({
      id: 'row-1',
      createdAt: now,
      actorId: 'admin-1',
      actorRole: 'admin',
      action: 'user.ban',
      targetType: 'user',
      targetId: 'user-2',
      summary: 'Banned bob',
      ipHash: 'iphash',
      metadata: { reason: 'spam', passkey: REDACTED },
    });
  });

  it('accepts no actor, no target and no metadata', () => {
    const row = buildAdminLogRow(null, { action: 'panic.restore', summary: 'Restored' }, null, now, 'row-2');
    expect(row.actorId).toBeNull();
    expect(row.actorRole).toBe('anonymous');
    expect(row.targetType).toBeNull();
    expect(row.targetId).toBeNull();
    expect(row.ipHash).toBeNull();
    expect(row.metadata).toBeNull();
  });

  it('gives each row its own id and time by default', () => {
    const a = buildAdminLogRow(null, { action: 'panic.restore', summary: 'x' });
    const b = buildAdminLogRow(null, { action: 'panic.restore', summary: 'x' });
    expect(a.id).not.toBe(b.id);
    expect(a.createdAt).toBeInstanceOf(Date);
  });

  it('refuses an invalid action code instead of storing it', () => {
    expect(() => buildAdminLogRow(null, { action: 'Not A Code', summary: 'x' })).toThrow(/Invalid admin action code/);
  });
});
