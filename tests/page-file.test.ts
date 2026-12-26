import { describe, expect, it } from 'vitest';
import { MAX_PAGE_FILE_SIZE, openPageFile, pageFile } from '../shared/utils/pageFile';
import { pageSchema, type PageDraft } from '../shared/utils/sitePages';

const category = '11111111-1111-4111-8111-111111111111';
const id = (n: number) => `22222222-2222-4222-8222-22222222222${n}`;
const block = { half: false, screens: 'all' as const, titles: {} };
const page = pageSchema.parse({
  slug: 'cinema', titles: { en: 'Cinema', fr: 'Cinéma' }, labels: { fr: 'Films' }, fallback: 'en', menu: true, audience: 'member', scene: 'neon',
  blocks: [
    { ...block, id: id(1), type: 'releases', order: 'popular', titles: { fr: 'Populaires' }, options: { count: 5, categories: [category] } },
    { ...block, id: id(2), type: 'releases', week: true, grid: true, half: true, options: { count: 8 } },
    { ...block, id: id(3), type: 'text', text: { en: 'Welcome', fr: 'Bienvenue' }, when: { role: 'staff', from: '2027-01-01T00:00:00.000Z' } },
    { ...block, id: id(4), type: 'guides', titles: { en: 'Guides', fr: 'Aide' } },
  ],
}) as PageDraft;
const raw = () => JSON.parse(pageFile(page));
const open = (value: unknown, taken: string[] = []) => openPageFile(JSON.stringify(value), new Set(taken));
const none = new Set<string>();

describe('page files', () => {
  it('brings back the same page with new block ids', () => {
    const opened = openPageFile(pageFile(page), none)!;
    expect(opened).toMatchObject({ skipped: 0, categories: 1 });
    expect(pageSchema.safeParse(opened.draft).success).toBe(true);
    const ids = opened.draft.blocks.map((b) => b.id);
    expect(new Set([...ids, ...page.blocks.map((b) => b.id)]).size).toBe(8);
    const same = (draft: PageDraft) => JSON.parse(JSON.stringify({
      ...draft, blocks: draft.blocks.map((b) => ({ ...b, id: 0, options: b.options && { ...b.options, categories: undefined } })),
    }));
    expect(same(opened.draft)).toEqual(same(page));
    // A second trip changes nothing more
    expect(same(openPageFile(pageFile(opened.draft), none)!.draft)).toEqual(same(page));
  });
  it('writes no id of this site', () => {
    const text = pageFile(page);
    expect(text).not.toContain(category);
    for (const { id: own } of page.blocks) expect(text).not.toContain(own);
  });
  it('takes a free address', () => {
    expect(open(raw(), ['cinema', 'cinema-2'])!.draft.slug).toBe('cinema-3');
    const long = 'a'.repeat(59) + '-bcd';
    const { slug } = open({ ...raw(), page: { ...raw().page, slug: long } }, [long])!.draft;
    expect(slug).toBe('a'.repeat(59) + '-2');
  });
  it('leaves out what it cannot show and keeps the rest', () => {
    const file = raw();
    file.page.scene = 'from-the-future';
    file.page.blocks.splice(1, 0, { ...block, type: 'hologram' }, { ...block, type: 'text', text: { fr: 'no default' } }, { ...block, type: 'text', text: { en: 'x' }, script: 'alert(1)' });
    file.page.blocks.push({ ...block, type: 'guides' });
    const opened = open(file)!;
    expect(opened.skipped).toBe(4);
    expect(opened.draft.scene).toBeUndefined();
    expect(opened.draft.blocks.map((b) => b.type)).toEqual(['releases', 'releases', 'text', 'guides']);
  });
  it('ignores categories and ids added by hand, and keeps twelve blocks', () => {
    const file = raw();
    file.page.blocks = Array.from({ length: 20 }, () => ({ ...block, id: id(1), type: 'releases', options: { count: 5, categories: [category], evil: 1 } }));
    const opened = open(file)!;
    expect(opened.draft.blocks).toHaveLength(12);
    expect(opened.skipped).toBe(8);
    expect(JSON.stringify(opened)).not.toMatch(new RegExp(`${category}|${id(1)}|evil`));
  });
  it.each([
    ['not JSON', 'nope'],
    ['a theme', JSON.stringify({ format: 'trackarr-theme', version: 1, theme: {} })],
    ['a newer format', pageFile(page).replace('"version": 1', '"version": 2')],
    ['a bad address', pageFile(page).replace('"cinema"', '"../admin"')],
    ['no title in the default language', pageFile(page).replace('"fallback": "en"', '"fallback": "de"')],
    ['too large', pageFile(page) + ' '.repeat(MAX_PAGE_FILE_SIZE)],
  ])('refuses %s', (_, text) => {
    expect(openPageFile(text, none)).toBeUndefined();
  });
});
