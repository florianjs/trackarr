import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE } from '../shared/utils/appearance';

const store = vi.hoisted(() => ({ value: null as string | null, queue: Promise.resolve() as Promise<unknown> }));

// One stored row, and an advisory lock held until the transaction ends.
vi.mock('../server/db', () => {
  const select = () => ({ from: () => ({ where: () => ({ limit: async () => {
    const value = store.value;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return value === null ? [] : [{ value }];
  } }) }) });
  const insert = () => ({ values: (row: { value: string }) => ({
    onConflictDoUpdate: async () => { store.value = row.value; },
  }) });
  const db = {
    select,
    insert,
    transaction: async (run: (tx: unknown) => Promise<unknown>) => {
      let release = () => {};
      const execute = async () => {
        const before = store.queue;
        store.queue = new Promise<void>((resolve) => { release = resolve; });
        await before;
      };
      try {
        return await run({ select, insert, execute });
      } finally {
        release();
      }
    },
  };
  return { db };
});
vi.mock('../server/tracker/client', () => ({ invalidateTracker: vi.fn() }));

import { forgetSetting, getAppearance, SETTINGS_KEYS, updateAppearance } from '../server/utils/settings';

describe('appearance writers', () => {
  beforeEach(() => {
    store.value = null;
    forgetSetting(SETTINGS_KEYS.APPEARANCE);
  });

  it('keeps both changes when two saves overlap, even the first ones', async () => {
    await Promise.all([
      updateAppearance((a) => ({ ...a, images: { ...a.images, homeBanner: '/uploads/appearance-0123456789abcdef.webp' } })),
      updateAppearance((a) => ({ ...a, login: { ...a.login, image: '/uploads/appearance-fedcba9876543210.webp' } })),
    ]);
    const saved = await getAppearance();
    expect(saved.images.homeBanner).toBe('/uploads/appearance-0123456789abcdef.webp');
    expect(saved.login.image).toBe('/uploads/appearance-fedcba9876543210.webp');
  });

  it('starts from the database, not from the cache of this node', async () => {
    const withImage = (image: string) => JSON.stringify({ ...DEFAULT_APPEARANCE, login: { ...DEFAULT_APPEARANCE.login, image } });
    store.value = withImage('/uploads/appearance-0000000000000000.webp');
    expect((await getAppearance()).login.image).toBe('/uploads/appearance-0000000000000000.webp'); // Cached
    store.value = withImage('/uploads/appearance-fedcba9876543210.webp'); // Written by another node
    const { current, next } = await updateAppearance((a) => a);
    expect(current.login.image).toBe('/uploads/appearance-fedcba9876543210.webp');
    expect(next).toEqual(current);
  });

  it('shows and preserves a home page published by a newer version', async () => {
    const row = (id: string) => ({ id, visible: true });
    const home = {
      ...DEFAULT_APPEARANCE.home, title: 'Our site', fromTheFuture: true,
      sections: [row('hero'), row('future-block'), { ...row('latest'), options: { newer: 1 } }, row('another-future-block')],
    };
    store.value = JSON.stringify({ ...DEFAULT_APPEARANCE, home });
    const shown = (await getAppearance()).home;
    expect(shown.title).toBe('Our site');
    expect(shown.sections?.map(({ id }) => id)).toEqual(['hero', 'latest']);

    await updateAppearance((a) => ({ ...a, radius: 'none' }));
    await updateAppearance((a) => ({ ...a, login: { ...a.login, image: '/uploads/appearance-0123456789abcdef.webp' } }));
    const saved = JSON.parse(store.value!);
    expect(saved.home).toEqual(home);
    expect(saved.radius).toBe('none');
    expect(saved.login.image).toBe('/uploads/appearance-0123456789abcdef.webp');
  });

  it('keeps an unreadable home page while showing the default one', async () => {
    const home = { design: 'unknown', sections: [{ id: 'future-block', visible: true }] };
    store.value = JSON.stringify({ ...DEFAULT_APPEARANCE, home });
    expect((await getAppearance()).home).toEqual(DEFAULT_APPEARANCE.home);
    await updateAppearance((a) => ({ ...a, radius: 'none' }));
    expect(JSON.parse(store.value!).home).toEqual(home);
  });

  it('serves a change made by another process within seconds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await getAppearance();
      store.value = JSON.stringify({ ...DEFAULT_APPEARANCE, radius: 'none' });
      vi.setSystemTime(Date.now() + 5001);
      expect((await getAppearance()).radius).toBe('none');
    } finally {
      vi.useRealTimers();
    }
  });
});
