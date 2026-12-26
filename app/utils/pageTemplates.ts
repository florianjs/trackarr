import type { PageBlock, PageDraft, PageLanguage } from '~~/shared/utils/sitePages';

export function newBlock(type: PageBlock['type']): PageBlock {
  return {
    id: crypto.randomUUID(), type, half: false, screens: 'all', titles: {},
    ...(type === 'text' ? { text: {} } : {}),
  };
}

export function pageTemplate(kind: 'cinema' | 'community' | 'blank', fallback: PageLanguage, t: (key: string) => string): PageDraft {
  const page: PageDraft = {
    slug: kind === 'blank' ? '' : kind, fallback, menu: true,
    titles: { [fallback]: kind === 'blank' ? '' : t('sitePages.' + kind) },
    labels: {}, audience: 'member', blocks: [],
  };
  if (kind === 'cinema') {
    page.scene = 'neon';
    page.blocks = [
      { ...newBlock('releases'), titles: { [fallback]: t('sitePages.week') }, grid: true, week: true, options: { count: 6, facts: ['size'] } },
      { ...newBlock('releases'), titles: { [fallback]: t('sitePages.popular') }, order: 'popular', half: true, options: { count: 5, facts: ['size', 'seeders'] } },
      { ...newBlock('polls'), half: true },
    ];
  }
  if (kind === 'community') {
    page.scene = 'citadel';
    page.blocks = [newBlock('quests'), { ...newBlock('shoutbox'), half: true }, { ...newBlock('online'), half: true }];
  }
  return page;
}
