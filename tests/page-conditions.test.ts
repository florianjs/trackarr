import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newBlock, pageTemplate } from '../app/utils/pageTemplates';
import { CONDITION_PLUGINS, conditionRatio, hiddenBy, pagePreview, pageSchema, type BlockConditions, type ConditionViewer, type PageDraft } from '../shared/utils/sitePages';
import { isPlugin } from '../shared/utils/sitePlugins';

const reads = vi.hoisted(() => ({ member: vi.fn(), settings: vi.fn(), stored: vi.fn() }));
vi.mock('../server/db', () => ({
  db: { select: () => ({ from: () => ({ where: () => ({ limit: reads.member }) }) }) },
}));
vi.mock('../server/utils/integratedPlugins', () => ({ getIntegratedPluginSettings: reads.settings }));
vi.mock('../server/utils/sitePlugins', () => ({ listSitePlugins: reads.stored }));
const { visibleBlocks } = await import('../server/utils/pageConditions');

const NOW = Date.parse('2027-01-10T12:00:00.000Z');
const viewer = (extra: Partial<ConditionViewer> = {}): ConditionViewer => ({ role: 'member', member: { days: 7, ratio: 1 }, plugins: new Set(), ...extra });
const visible = (when: BlockConditions | undefined, who = viewer(), now = NOW) => !hiddenBy(when, who, now).length;

describe('block conditions', () => {
  it('adds no restriction when nothing is set', () => {
    expect(visible(undefined)).toBe(true);
    expect(visible({}, { role: 'member' })).toBe(true);
  });

  it('includes the lower bound and excludes the upper one', () => {
    expect(visible({ age: { op: 'under', days: 7 } })).toBe(false);
    expect(visible({ age: { op: 'under', days: 7 } }, viewer({ member: { days: 6.999, ratio: 1 } }))).toBe(true);
    expect(visible({ age: { op: 'from', days: 7 } })).toBe(true);
    expect(visible({ ratio: { op: 'under', value: 1 } })).toBe(false);
    expect(visible({ ratio: { op: 'from', value: 1 } })).toBe(true);
  });

  it('never calls a member without downloads low on ratio', () => {
    expect(conditionRatio(0, 0)).toBeNull();
    expect(conditionRatio(500, 1000)).toBe(0.5);
    const fresh = viewer({ member: { days: 0, ratio: conditionRatio(0, 0) } });
    expect(visible({ ratio: { op: 'under', value: 1000 } }, fresh)).toBe(false);
    expect(visible({ ratio: { op: 'from', value: 1000 } }, fresh)).toBe(true);
  });

  it('switches at the exact scheduled instants', () => {
    const when = { from: new Date(NOW).toISOString(), until: new Date(NOW + 1000).toISOString() };
    expect([-1, 0, 999, 1000].map(offset => visible(when, viewer(), NOW + offset))).toEqual([false, true, true, false]);
  });

  it('tests a plugin that is on or off and lists every mismatch', () => {
    expect(visible({ plugin: { id: 'polls', on: false } })).toBe(true);
    expect(visible({ plugin: { id: 'polls', on: true } })).toBe(false);
    expect(hiddenBy({ role: 'staff', ratio: { op: 'under', value: 1 }, plugin: { id: 'polls', on: true }, from: new Date(NOW + 1).toISOString() }, viewer(), NOW))
      .toEqual(['role', 'ratio', 'plugin', 'schedule']);
  });

  it('hides the block when a fact is unknown', () => {
    const unknown: ConditionViewer = { role: 'admin' };
    for (const op of ['under', 'from'] as const) {
      expect(visible({ age: { op, days: 1 } }, unknown)).toBe(false);
      expect(visible({ ratio: { op, value: 1 } }, unknown)).toBe(false);
    }
    for (const on of [true, false]) expect(visible({ plugin: { id: 'polls', on } }, unknown)).toBe(false);
  });

  it('accepts only the five conditions, for real plugins and ordered dates', () => {
    expect(CONDITION_PLUGINS.every(isPlugin)).toBe(true);
    const page = pageTemplate('cinema', 'fr', key => key);
    const parse = (when: unknown) => pageSchema.safeParse({ ...page, blocks: [{ ...newBlock('releases'), when }] }).success;
    expect(parse({ role: 'staff', age: { op: 'under', days: 7 } })).toBe(true);
    for (const bad of [{ country: 'FR' }, { role: 'owner' }, { age: { op: 'under', days: 0 } }, { ratio: { op: 'is', value: 1 } },
      { plugin: { id: 'launch', on: true } }, { from: '2027-01-02T00:00:00.000Z', until: '2027-01-01T00:00:00.000Z' }]) expect(parse(bad)).toBe(false);
    expect(pagePreview.safeParse({ draft: page, role: 'member', member: { days: 1, ratio: null, role: 'admin' } }).success).toBe(false);
  });
});

describe('server filtering', () => {
  const page = (...conditions: (BlockConditions | undefined)[]): PageDraft => ({
    ...pageTemplate('blank', 'en', key => key), blocks: conditions.map(when => ({ ...newBlock('releases'), when })),
  });
  beforeEach(() => {
    vi.clearAllMocks();
    reads.member.mockResolvedValue([{ created: new Date(Date.now() - 2 * 86400000), up: 50, down: 100 }]);
    reads.settings.mockResolvedValue({ shoutboxEnabled: true, rewards: null, watchlistEnabled: true });
    reads.stored.mockResolvedValue([{ enabled: true, config: { id: 'polls' } }, { enabled: false, config: { id: 'guides' } }]);
  });

  it('reads nothing for a page without conditions', async () => {
    const result = await visibleBlocks(page(undefined, { role: 'staff' }), { role: 'member', userId: 'a' });
    expect(result.page.blocks).toHaveLength(1);
    expect([reads.member, reads.settings, reads.stored].some(read => read.mock.calls.length)).toBe(false);
  });

  it('uses the stored member, never exposes conditions and keeps siblings', async () => {
    const draft = page({ age: { op: 'under', days: 7 } }, { ratio: { op: 'from', value: 1 } }, undefined, { plugin: { id: 'guides', on: false } }, { plugin: { id: 'quests', on: true } });
    // A sample member is an admin preview feature: it loses to the stored one.
    const result = await visibleBlocks(draft, { role: 'member', userId: 'a', member: { days: 900, ratio: 9 } });
    expect(result.page.blocks.map(row => row.id)).toEqual([0, 2, 3].map(i => draft.blocks[i]!.id));
    expect(JSON.stringify(result.page)).not.toContain('when');
    expect(result.hidden).toEqual({ [draft.blocks[1]!.id]: ['ratio'], [draft.blocks[4]!.id]: ['plugin'] });
    expect(reads.member).toHaveBeenCalledTimes(1);
  });

  it('hides only the dependent blocks when a read fails', async () => {
    reads.member.mockRejectedValue(new Error('database details'));
    reads.settings.mockRejectedValue(new Error('database details'));
    const draft = page({ age: { op: 'from', days: 1 } }, { plugin: { id: 'polls', on: false } }, undefined);
    const result = await visibleBlocks(draft, { role: 'admin', userId: 'a' });
    expect(result.page.blocks.map(row => row.id)).toEqual([draft.blocks[2]!.id]);
  });
});
