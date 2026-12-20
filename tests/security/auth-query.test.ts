import { afterEach, describe, expect, it, vi } from 'vitest';

const execute = vi.hoisted(() => vi.fn());
vi.mock('../../server/db', () => {
  const query = {
    from: () => query,
    where: () => query,
    limit: () => query,
    prepare: () => ({ execute }),
  };
  return { db: { select: () => query } };
});
vi.mock('../../server/utils/settings', () => ({ isStaffTwoFactorRequired: () => false }));

const { readAuthUser, requireAuthSession } = await import('../../server/utils/adminAuth');

describe('prepared member lookup', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    execute.mockReset();
  });

  it('binds each member independently and reads the database again on the next request', async () => {
    execute.mockResolvedValueOnce([{ roleId: 'alice' }])
      .mockResolvedValueOnce([{ roleId: 'bob' }])
      .mockResolvedValueOnce([]);
    expect((await readAuthUser('a'))?.roleId).toBe('alice');
    expect((await readAuthUser('b'))?.roleId).toBe('bob');
    expect(await readAuthUser('a')).toBeUndefined();
    expect(execute.mock.calls).toEqual([[{ userId: 'a' }], [{ userId: 'b' }], [{ userId: 'a' }]]);
  });

  it('reuses the middleware check within one request and rejects a later revocation', async () => {
    const row = { sessionVersion: 2, isBanned: false, isAdmin: false, isModerator: false };
    const clear = vi.fn();
    vi.stubGlobal('clearUserSession', clear);
    vi.stubGlobal('createError', (error: unknown) => error);
    vi.stubGlobal('requireUserSession', () => ({ user: { id: 'alice', isAdmin: true }, sessionVersion: 2 }));

    const first = await requireAuthSession({ context: { authUser: row } } as never);
    expect(first.user.isAdmin).toBe(false);
    expect(execute).not.toHaveBeenCalled();

    execute.mockResolvedValueOnce([{ ...row, sessionVersion: 3 }]);
    await expect(requireAuthSession({ context: {} } as never)).rejects.toMatchObject({ statusCode: 401 });
    expect(clear).toHaveBeenCalledOnce();
  });
});
