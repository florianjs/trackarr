import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { archiveBinding } from '../server/federation/archive';
import { requestSchema } from '../server/federation/protocol';

describe('private archive storage', () => {
  it('pins an exact local agreement and keeps deposit rights off the catalogue channel', () => {
    const binding = { id: 'a'.repeat(64), generation: randomUUID() };
    expect(archiveBinding.safeParse(binding).success).toBe(true);
    for (const change of [{ id: 'b.example' }, { generation: '' }, { generation: '*' }, { role: 'read' }]) {
      expect(archiveBinding.safeParse({ ...binding, ...change }).success).toBe(false);
    }
    for (const action of ['begin', 'put', 'commit', 'prune', 'get', 'release']) {
      expect(requestSchema.safeParse({ ...binding, action }).success).toBe(false);
    }
  });
});
