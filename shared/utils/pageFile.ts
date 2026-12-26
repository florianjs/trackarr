import { z } from 'zod';
import { PAGE_LIMIT, pageHeader, pageSchema, type PageBlock, type PageDraft } from './sitePages';

/**
 * A custom page as a file another site can open. It holds the page an admin
 * wrote: address, texts, access, blocks and conditions. Whatever the blocks
 * read (guides, polls, chat, sponsor) belongs to a site and is not in it.
 * Categories are left out too, since their ids mean nothing elsewhere.
 */
const FORMAT = 'trackarr-page';
export const MAX_PAGE_FILE_SIZE = 256 * 1024;

const fileSchema = z.object({
  format: z.literal(FORMAT),
  version: z.literal(1),
  page: pageHeader.extend({ scene: z.unknown(), blocks: z.array(z.record(z.string(), z.unknown())).max(100) }),
});

export type OpenedPage = {
  draft: PageDraft;
  /** Blocks this version cannot show, left out */
  skipped: number;
  /** Release lists that had their own categories on the other site */
  categories: number;
};

export function pageFile(draft: PageDraft): string {
  const page = {
    ...draft,
    blocks: draft.blocks.map(({ id: _id, options, ...block }) => {
      const { categories, ...rest } = options ?? {};
      const own = Array.isArray(categories) && categories.length > 0;
      return { ...block, options: Object.keys(rest).length ? rest : undefined, filtered: own || undefined };
    }),
  };
  return JSON.stringify({ format: FORMAT, version: 1, page }, null, 2) + '\n';
}

/** The first free address: cinema, cinema-2, cinema-3 */
function freeSlug(slug: string, taken: ReadonlySet<string>) {
  let free = slug;
  for (let n = 2; taken.has(free); n++) free = slug.slice(0, 60).replace(/-$/, '') + '-' + n;
  return free;
}

/**
 * The page in a file, as a new draft: nothing is saved, and no existing page is
 * replaced. Every block gets a new id and is checked on its own, so one block
 * from a newer version does not lose the rest of the page.
 */
export function openPageFile(text: string, taken: ReadonlySet<string>): OpenedPage | undefined {
  if (new TextEncoder().encode(text).length > MAX_PAGE_FILE_SIZE) return;
  let json: unknown;
  try { json = JSON.parse(text); } catch { return; }
  const file = fileSchema.safeParse(json).data;
  if (!file) return;
  const { blocks, scene, ...header } = file.page;
  const base = { ...header, slug: freeSlug(header.slug, taken), blocks: [] };
  const page = pageSchema.safeParse({ ...base, scene }).data ?? pageSchema.safeParse(base).data;
  if (!page) return;

  const kept: PageBlock[] = [];
  let categories = 0;
  for (const { filtered, ...block } of blocks) {
    if (kept.length === PAGE_LIMIT) break;
    const options = z.record(z.string(), z.unknown()).safeParse(block.options).data;
    const candidate = {
      ...block,
      id: crypto.randomUUID(),
      ...(options ? { options: { ...options, categories: undefined } } : {}),
    };
    // The whole page is checked again: a block may only be allowed once
    const valid = pageSchema.safeParse({ ...page, blocks: [...kept, candidate] }).data;
    if (!valid) continue;
    kept.push(valid.blocks.at(-1)!);
    if (filtered === true) categories++;
  }
  return { draft: { ...page, blocks: kept }, skipped: blocks.length - kept.length, categories };
}
