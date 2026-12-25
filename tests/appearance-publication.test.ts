import { describe, expect, it, vi } from 'vitest';

vi.mock('../server/utils/adminLog', () => ({ changedKeys: vi.fn(), describeFields: vi.fn(), logAdminAction: vi.fn() }));
vi.mock('../server/utils/localeSource', () => ({ getLocaleSource: vi.fn() }));

import { mergeGeneral, settleQuestImage } from '../server/utils/appearancePublication';
import { DEFAULT_APPEARANCE, type HomeSettings } from '../shared/utils/appearance';
import { grantedQuests } from '../app/utils/questDisplay';

const A = '/uploads/quest-aaaaaaaaaaaaaaaa.webp';
const B = '/uploads/quest-bbbbbbbbbbbbbbbb.webp';
const home = (questImage?: string | null, extra: Partial<HomeSettings> = {}): HomeSettings =>
  ({ ...DEFAULT_APPEARANCE.home, questImage, ...extra });
const custom = { sections: [{ id: 'quests' as const, visible: true, options: { questBackdrop: 'custom' as const } }] };

describe('settleQuestImage', () => {
  it('refuses an upload or a removal prepared against another image', () => {
    expect(settleQuestImage(home(), home(B), { publish: true, uploading: true })).toBeNull();
    expect(settleQuestImage(home(A), home(B), { publish: true, uploading: true })).toBeNull();
    expect(settleQuestImage(home(null), home(B), { publish: true, replaces: A })).toBeNull();
    expect(settleQuestImage(home(null), home(B), { publish: true, replaces: null })).toBeNull();
    expect(settleQuestImage(home(A), home(B), { publish: true, replaces: A })).toBeNull();
  });

  it('accepts them when the image is still the one seen', () => {
    expect(settleQuestImage(home(), home(), { publish: true, uploading: true })).not.toBeNull();
    expect(settleQuestImage(home(null), home(null), { publish: true, uploading: true })).not.toBeNull();
    expect(settleQuestImage(home(A), home(A), { publish: true, uploading: true })).not.toBeNull();
    expect(settleQuestImage(home(null), home(A), { publish: true, replaces: A })?.questImage).toBeNull();
    // Already removed by someone else
    expect(settleQuestImage(home(null), home(), { publish: true, replaces: A })?.questImage).toBeNull();
    // Older clients do not name it
    expect(settleQuestImage(home(null), home(A), { publish: true })?.questImage).toBeNull();
  });

  it('gives the live image and its framing to a client that does not edit it', () => {
    const live = home(B, { questFocus: 20 });
    for (const publish of [true, false]) {
      expect(settleQuestImage(home(undefined, { questFocus: 80 }), live, { publish })).toMatchObject({ questImage: B, questFocus: 20 });
    }
    expect(settleQuestImage(home(A), live, { publish: false })).toMatchObject({ questImage: B, questFocus: 20 });
  });

  it('falls back to a shipped backdrop when the image is gone', () => {
    const settled = settleQuestImage(home(undefined, custom), home(), { publish: true });
    expect(settled?.questImage).toBeUndefined();
    expect(settled?.sections?.[0]?.options?.questBackdrop).not.toBe('custom');
  });
});

it('never replaces the live home or images with the general settings', () => {
  const stored = { ...DEFAULT_APPEARANCE, home: home(B) };
  const next = mergeGeneral(stored, { ...DEFAULT_APPEARANCE, radius: stored.radius }, {});
  expect(next.home).toBe(stored.home);
  expect(next.images).toBe(stored.images);
});

it('lists only the quests a claim granted', () => {
  const quests = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
  const ids = (result: { autoClaimed: string[]; claimed?: boolean }) => grantedQuests({ quests, ...result }, 'a').map(q => q.id);
  expect(ids({ claimed: true, autoClaimed: [] })).toEqual(['a']);
  expect(ids({ claimed: false, autoClaimed: [] })).toEqual([]);
  expect(ids({ claimed: true, autoClaimed: ['a', 'c'] })).toEqual(['a', 'c']);
});
