import { describe, expect, it, vi } from 'vitest';
import { pageTemplate, newBlock } from '../app/utils/pageTemplates';
import { pageAllowed, pageChange, pageLinkText, pagePreview, pageRole, pageSchema, pageText } from '../shared/utils/sitePages';
import { pageLists } from '../server/utils/pageLists';

const cinema = () => pageTemplate('cinema', 'fr', key => key);

describe('custom pages', () => {
  it('shares one layout and falls back per field, including partial RTL translations', () => {
    const page = cinema();
    page.titles.ar = 'السينما';
    page.labels.fr = 'Films';
    const result = pageSchema.parse(page);
    expect(pageText(result.titles, 'fr', 'ar')).toBe('السينما');
    expect(pageLinkText({ ...result, id: 'a' }, 'ar')).toBe('Films');
    expect(pageText(result.blocks[0]!.titles, 'fr', 'ar')).toEqual(page.blocks[0]!.titles.fr);
    expect(pageSchema.safeParse({ ...page, fallback: 'ja' }).success).toBe(false);
  });

  it('keeps stable instance keys, drops unknown display options and rejects duplicate IDs', () => {
    const page = cinema();
    const first = page.blocks[0]!;
    const extra = Array.from({ length: 3 }, () => newBlock('releases'));
    page.blocks.reverse().push(...extra);
    extra[0]!.options = { count: 10, density: 'bad', unknown: 'test' };
    const saved = pageSchema.parse(page);
    expect(saved.blocks[3]!.options).toEqual({ count: 10 });
    expect(saved.blocks.find(row => row.id === first.id)?.options?.count).toBe(6);
    expect(saved.blocks.filter(row => row.type === 'releases')).toHaveLength(5);
    expect(pageSchema.safeParse({ ...page, blocks: [first, first] }).success).toBe(false);
    expect(pageSchema.safeParse({ ...page, blocks: [...page.blocks, newBlock('polls')] }).success).toBe(false);
  });

  it('keeps previews explicit, rejects forged roles and validates lifecycle commands', () => {
    const draft = cinema();
    expect(pageAllowed('staff', pageRole({ isModerator: true }))).toBe(true);
    expect(pageAllowed('admin', pageRole({ isModerator: true }))).toBe(false);
    expect(pageAllowed('member', pageRole({ isAdmin: true }))).toBe(true);
    expect(pagePreview.safeParse({ role: 'owner', draft }).success).toBe(false);
    expect(pagePreview.safeParse({ role: 'member', draft, action: 'publish' }).success).toBe(false);
    const save = { action: 'save', draft, revision: 0 };
    expect(pageChange.safeParse(save).success).toBe(true);
    for (const bad of [{ revision: 1 }, { id: crypto.randomUUID() }, { role: 'admin' }, { action: 'archive' },
      { draft: { ...draft, slug: '../admin' } }, { action: 'publish', draft: { ...draft, blocks: [] } }]) {
      expect(pageChange.safeParse({ ...save, ...bad }).success).toBe(false);
    }
  });

  it('batches compatible reads once per request, keeps order independent and isolates a failed selection', async () => {
    const group = Array.from({ length: 5 }, () => newBlock('releases'));
    group[0]!.order = 'rare';
    group[1]!.order = 'popular';
    group[2]!.options = { categories: ['one', 'two'] };
    group[3]!.options = { categories: ['two', 'one'] };
    group[4]!.week = true;
    const load = vi.fn(async ({ week, categories }: { week: boolean; categories: string[] }) => {
      if (week) throw new Error('private database details');
      return ['b','a'].map(hash => ({ hash, name: categories.join(), category: null, size: 2, created: '', poster: null, banner: null }));
    });
    const stats = vi.fn(async () => new Map([['b', { seeders: 4, leechers: 0 }]]));
    const { lists, failed } = await pageLists(group, load, stats);
    expect(load).toHaveBeenCalledTimes(3);
    expect(stats).toHaveBeenCalledExactlyOnceWith(['b','a']);
    expect(lists[group[0]!.id]![0]!.hash).toBe('a');
    expect(lists[group[1]!.id]![0]!.hash).toBe('b');
    expect(lists[group[2]!.id]![0]!.name).toBe('one,two');
    expect(failed).toEqual([group[4]!.id]);
    await pageLists(group, load, stats);
    expect(load).toHaveBeenCalledTimes(6);
  });
});
