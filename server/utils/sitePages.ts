import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { sitePages as pages } from '../db/schema';
import { checkPanic } from './sitePlugins';
import { visibleBlocks } from './pageConditions';
import { pageAllowed, pageHeader, pageSchema, type PageChange, type PageEdit, type PageLink, type PageRole } from '../../shared/utils/sitePages';

const active = eq(pages.archived, false);
function editable(row: typeof pages.$inferSelect): PageEdit {
  return {
    id: row.id, revision: row.revision, draft: pageSchema.parse(row.draft),
    liveSlug: row.published ? pageHeader.parse(row.published).slug : null,
  };
}

export async function listPages() {
  const rows = await db.select().from(pages).where(active).orderBy(pages.id);
  return rows.map(editable);
}

// The menu reference lives on the page ID itself. Only the published projection
// is visible here, so drafts and renamed URLs cannot get out of sync.
export async function pageMenu(role: PageRole): Promise<PageLink[]> {
  const rows = await db.select({ id: pages.id, header: sql<unknown>`${pages.published} - 'blocks'` })
    .from(pages).where(and(active, sql`${pages.published}->>'menu' = 'true'`)).orderBy(pages.id);
  return rows.flatMap(row => {
    const header = pageHeader.safeParse(row.header);
    return header.success && pageAllowed(header.data.audience, role) ? [{ ...header.data, id: row.id }] : [];
  });
}

// Every member read goes through here, so a block hidden by a condition is
// also unavailable to the image and presence routes of its page.
export async function publishedPage(slug: string, role: PageRole, userId: string) {
  const [row] = await db.select({ live: pages.published }).from(pages)
    .where(and(active, sql`${pages.published}->>'slug' = ${slug}`)).limit(1);
  const page = pageSchema.safeParse(row?.live);
  if (!page.success || !pageAllowed(page.data.audience, role)) throw createError({ statusCode: 404 });
  return (await visibleBlocks(page.data, { role, userId })).page;
}

export async function savePage(change: PageChange) {
  return db.transaction(async tx => {
    await checkPanic(tx);
    // Serialize the two slug namespaces, even on first insert across replicas.
    await tx.execute(sql`select pg_advisory_xact_lock(7202631)`);
    const ids = await tx.select({
      id: pages.id, draft: sql<string>`${pages.draft}->>'slug'`,
      live: sql<string | null>`${pages.published}->>'slug'`,
    }).from(pages).where(active);
    if (change.draft && ids.some(row => row.id !== change.id &&
      (row.draft === change.draft?.slug || row.live === change.draft?.slug))) {
      throw createError({ statusCode: 409, statusMessage: 'Slug taken' });
    }
    const revision = change.revision + 1;
    const values = {
      revision, draft: change.draft,
      published: change.action === 'save' ? undefined : change.action === 'publish' ? change.draft : null,
      archived: change.action === 'archive',
    };
    if (!change.id && ids.length >= 50) throw createError({ statusCode: 422 });
    const [row] = change.id
      ? await tx.update(pages).set(values)
          .where(and(active, eq(pages.id, change.id), eq(pages.revision, change.revision))).returning()
      : await tx.insert(pages).values({ ...values, id: randomUUID(), draft: change.draft! }).returning();
    if (!row) throw createError({ statusCode: 409, statusMessage: 'Stale page' });
    return editable(row);
  });
}
